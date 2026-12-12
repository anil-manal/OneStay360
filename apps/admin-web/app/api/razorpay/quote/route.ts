import { NextRequest, NextResponse } from "next/server";
import { computeServerLicenseQuote } from "@/lib/razorpay-server";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { businessId, propertyId, promoCode, includeGst = true } = body || {};

    if (!businessId || !propertyId) {
      return NextResponse.json(
        { error: "businessId and propertyId are required" },
        { status: 400 }
      );
    }

    const quote = await computeServerLicenseQuote({
      businessId,
      propertyId,
      promoCode,
      includeGst,
    });

    return NextResponse.json({
      success: true,
      ...quote,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Promo code not valid or quote failed" },
      { status: 400 }
    );
  }
}
