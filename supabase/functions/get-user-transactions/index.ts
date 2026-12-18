import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

/**
 * Derive the user-facing display status from the payment + its latest payout + its card.
 *
 * Rules:
 * 1. payment.status = failed/cancelled              → "failed" / "cancelled"
 * 2. payment.status = card_verification_pending     → "card_in_review" when the card's
 *    photos are submitted for review, else "card_verification_pending"
 * 3. payment.status = card_verification_failed      → "card_verification_failed"
 * 4. payment.status = kyc_pending                   → "merchant_kyc_pending"
 * 5. payment.status = merchant_kyc_review           → "merchant_kyc_review"
 * 6. payment.status = merchant_kyc_failed           → "merchant_kyc_failed"
 * 7. payment.status = refund_pending                → "refund_pending"
 * 8. payment.status = refunded                      → "refunded"
 * 9. payment.status = settlement_pending            → check payout:
 *      payout.status = completed                    → "completed"
 *      otherwise                                    → "settlement_pending"
 * 10. payment.status = settlement_in_progress       → check payout:
 *      payout.status = completed                    → "completed"
 *      otherwise                                    → "settlement_in_progress"
 * 11. payment.status = on_hold                      → "on_hold"
 * 12. payment.status = completed                    → "completed"
 * 13. payment.status = pending/processing           → "processing"
 */
function deriveDisplayStatus(payment: any, payout: any, cardStatus: string | null): string {
  const s = payment.status;

  if (s === "failed") return "failed";
  if (s === "cancelled") return "cancelled";

  if (s === "card_verification_pending") {
    return cardStatus === "submitted" ? "card_in_review" : "card_verification_pending";
  }
  if (s === "card_verification_failed") return "card_verification_failed";

  if (s === "kyc_pending") return "merchant_kyc_pending";
  if (s === "merchant_kyc_review") return "merchant_kyc_review";
  if (s === "merchant_kyc_failed") return "merchant_kyc_failed";

  if (s === "refund_pending") return "refund_pending";
  if (s === "refunded") return "refunded";

  if (s === "completed") return "completed";

  if (s === "settlement_pending") {
    if (payout && payout.status === "completed") return "completed";
    return "settlement_pending";
  }

  if (s === "settlement_in_progress") {
    if (payout && payout.status === "completed") return "completed";
    return "settlement_in_progress";
  }

  if (s === "on_hold") return "on_hold";

  // pending / processing
  return "processing";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { userId, page = 1, limit = 20, status } = await req.json();

    if (!userId) {
      return new Response(
        JSON.stringify({ error: "User ID is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const offset = (page - 1) * limit;

    let query = supabase
      .from("payments")
      .select(`
        id,
        payment_reference,
        amount,
        charges,
        gst,
        discount,
        total_amount,
        status,
        card_type,
        gateway_transaction_id,
        failure_reason,
        bill_file_url,
        gateway_environment,
        created_at,
        completed_at,
        updated_at,
        beneficiary_details,
        category_details,
        selected_payment_option,
        transaction_summary,
        payment_gateway_id,
        payment_gateway_settings!payment_gateway_id(gateway_name, registered_name, gst_number)
      `, { count: "exact" })
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    // Determine which DB statuses to query for the requested display status filter
    // Some display statuses map 1:1 to a DB status; others depend on payout data
    // and must be resolved in-memory after enrichment.
    let dbStatuses: string[] | null = null;
    let needsInMemoryFilter = false;

    if (status && status !== "all") {
      switch (status) {
        case "completed":
          // "completed" can come from payment.status = "completed" OR
          // settlement_pending + payout completed. Fetch both and filter in-memory.
          dbStatuses = ["completed", "settlement_pending"];
          needsInMemoryFilter = true;
          break;
        case "settlement_pending":
          // Includes both settlement_pending and settlement_in_progress DB statuses,
          // but only those whose payout has NOT completed yet.
          dbStatuses = ["settlement_pending", "settlement_in_progress"];
          needsInMemoryFilter = true;
          break;
        case "kyc_pending":
        case "merchant_kyc_pending":
          // Includes kyc_pending and merchant_kyc_review at DB level
          dbStatuses = ["kyc_pending", "merchant_kyc_review"];
          break;
        case "merchant_kyc_review":
          dbStatuses = ["merchant_kyc_review"];
          break;
        case "card_verification_pending":
        case "card_in_review":
          // Display depends on the card's review state, resolved in-memory
          dbStatuses = ["card_verification_pending"];
          needsInMemoryFilter = true;
          break;
        case "settlement_in_progress":
          dbStatuses = ["settlement_pending", "settlement_in_progress"];
          needsInMemoryFilter = true;
          break;
        case "failed":
          // Includes both failed and cancelled
          dbStatuses = ["failed", "cancelled"];
          break;
        case "processing":
          // "processing" display includes both "processing" and "pending" DB statuses
          dbStatuses = ["processing", "pending"];
          break;
        default:
          // 1:1 mapping (refunded, refund_pending, etc.)
          dbStatuses = [status];
          break;
      }
    }

    if (dbStatuses) {
      query = query.in("status", dbStatuses);
    }

    // For in-memory filters we need ALL matching records (no pagination) so we
    // can correctly filter and then paginate the enriched results.
    if (needsInMemoryFilter) {
      query = query.range(0, 9999);
    }

    const { data: payments, error, count } = await query;

    if (error) {
      return new Response(
        JSON.stringify({ error: "An unexpected error occurred. Please try again." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!payments || payments.length === 0) {
      return new Response(
        JSON.stringify({ payments: [], total: count || 0, page, limit, totalPages: Math.ceil((count || 0) / limit) }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Fetch latest payout for each payment (by payment_id)
    const paymentIds = payments.map((p: any) => p.id);
    const { data: payouts } = await supabase
      .from("payouts")
      .select("id, payment_id, status, completed_at, utr_number, gateway_transaction_id, failure_reason, payout_reference, payout_type, refund_reason, refunded_at")
      .in("payment_id", paymentIds)
      .order("created_at", { ascending: false });

    // Build a map: payment_id → latest payout
    const payoutMap: Record<string, any> = {};
    if (payouts) {
      for (const payout of payouts) {
        if (payout.payment_id && !payoutMap[payout.payment_id]) {
          payoutMap[payout.payment_id] = payout;
        }
      }
    }

    // Build a map: card_id → card status (to distinguish card verification
    // pending from card in review)
    const cardStatusMap: Record<string, string> = {};
    const { data: userCards } = await supabase
      .from("user_cards")
      .select("id, status")
      .eq("user_id", userId);
    for (const card of userCards || []) {
      cardStatusMap[card.id] = card.status;
    }

    // Fetch onboarding tokens for kyc_pending payments so the app can show
    // the same merchant-onboarding link the website emails to the receiver.
    const kycPaymentIds = payments
      .filter((p: any) => p.status === "kyc_pending")
      .map((p: any) => p.id);
    const onboardingTokenMap: Record<string, string> = {};
    if (kycPaymentIds.length > 0) {
      const { data: onboardingRows } = await supabase
        .from("merchant_onboarding")
        .select("payment_id, token")
        .in("payment_id", kycPaymentIds);
      for (const row of onboardingRows || []) {
        if (row.token && !onboardingTokenMap[row.payment_id]) {
          onboardingTokenMap[row.payment_id] = row.token;
        }
      }
    }
    const appUrl = (Deno.env.get("APP_URL") || "https://paybycard.in").trim();

    // Enrich each payment with display_status and payout info
    let enriched = payments.map((payment: any) => {
      const payout = payoutMap[payment.id] || null;
      const cardStatus = payment.card_id ? cardStatusMap[payment.card_id] || null : null;
      const displayStatus = deriveDisplayStatus(payment, payout, cardStatus);
      const onboardingToken = onboardingTokenMap[payment.id] || null;
      return {
        ...payment,
        display_status: displayStatus,
        merchant_kyc_url: onboardingToken
          ? `${appUrl}/merchant-onboarding?token=${onboardingToken}`
          : null,
        payout: payout
          ? {
              id: payout.id,
              status: payout.status,
              payout_reference: payout.payout_reference,
              completed_at: payout.completed_at,
              utr_number: payout.utr_number,
              gateway_transaction_id: payout.gateway_transaction_id,
              failure_reason: payout.failure_reason,
              payout_type: payout.payout_type,
              refund_reason: payout.refund_reason,
              refunded_at: payout.refunded_at,
            }
          : null,
      };
    });

    // Apply in-memory filter for display statuses that depend on payout
    if (needsInMemoryFilter && status && status !== "all") {
      enriched = enriched.filter((p: any) => p.display_status === status);
    }

    // When we fetched all records for in-memory filtering, paginate the
    // filtered results manually so the page/limit contract is preserved.
    if (needsInMemoryFilter) {
      const filteredTotal = enriched.length;
      const totalPages = Math.max(1, Math.ceil(filteredTotal / limit));
      const startIdx = (page - 1) * limit;
      const paged = enriched.slice(startIdx, startIdx + limit);
      return new Response(
        JSON.stringify({
          payments: paged,
          total: filteredTotal,
          page,
          limit,
          totalPages,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        payments: enriched,
        total: count || 0,
        page,
        limit,
        totalPages: Math.ceil((count || 0) / limit),
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    return new Response(
      JSON.stringify({ error: error.message || "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});


// redeploy
