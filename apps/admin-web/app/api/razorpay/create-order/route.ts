import { NextRequest, NextResponse } from "next/server";
import { computeServerLicenseQuote, getRazorpayCredentials } from "@/lib/razorpay-server";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { businessId, propertyId, purpose = "monthly", promoCode, includeGst = true } = body || {};

    if (!businessId || !propertyId) {
      return NextResponse.json(
        { error: "businessId and propertyId are required" },
        { status: 400 }
      );
    }

    const creds = await getRazorpayCredentials(businessId);
    if (!creds) {
      return NextResponse.json(
        { error: "Razorpay credentials not configured. Please configure in system/razorpay_platform." },
        { status: 500 }
      );
    }

    const quote = await computeServerLicenseQuote({
      businessId,
      propertyId,
      promoCode,
      includeGst,
    });

    const amountInPaise = quote.totalAmount * 100;
    const authHeader = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString("base64");
    const receiptId = `act_${propertyId.slice(0, 12)}_${Date.now()}`;

    const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${authHeader}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: amountInPaise,
        currency: "INR",
        receipt: receiptId,
        notes: {
          businessId,
          propertyId,
          purpose,
          totalBeds: quote.totalBeds,
          pricePerBed: quote.pricePerBed,
          baseAmount: quote.baseAmount,
          discountAmount: quote.discountAmount,
          gstAmount: quote.gstAmount,
          totalAmount: quote.totalAmount,
          promoCode: quote.appliedPromo || "",
        },
      }),
    });

    if (!rzpRes.ok) {
      const errorJson = await rzpRes.json().catch(() => ({}));
      console.error("Razorpay API error:", errorJson);
      return NextResponse.json(
        { error: errorJson?.error?.description || "Razorpay order creation failed" },
        { status: rzpRes.status }
      );
    }

    const orderData = await rzpRes.json();

    return NextResponse.json({
      success: true,
      orderId: orderData.id,
      amount: orderData.amount,
      currency: orderData.currency || "INR",
      totalBeds: quote.totalBeds,
      pricePerBed: quote.pricePerBed,
      planName: quote.planName,
      baseAmount: quote.baseAmount,
      discountAmount: quote.discountAmount,
      appliedPromo: quote.appliedPromo,
      gstAmount: quote.gstAmount,
      totalAmount: quote.totalAmount,
      razorpayKeyId: creds.keyId,
    });
  } catch (err: any) {
    console.error("Create order route error:", err);
    return NextResponse.json(
      { error: err.message || "Internal server error" },
      { status: 500 }
    );
  }
}
