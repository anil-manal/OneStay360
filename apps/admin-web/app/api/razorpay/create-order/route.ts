import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/firebase";
import { doc, getDoc } from "firebase/firestore";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { businessId, propertyId, totalBeds = 6, purpose = "monthly", promoCode } = body || {};

    if (!businessId || !propertyId) {
      return NextResponse.json(
        { error: "businessId and propertyId are required" },
        { status: 400 }
      );
    }

    // 1. Fetch Razorpay platform keys from Firestore system/razorpay_platform
    let keyId = process.env.RAZORPAY_KEY_ID || "";
    let keySecret = process.env.RAZORPAY_KEY_SECRET || "";

    if (!keyId || !keySecret) {
      try {
        const platSnap = await getDoc(doc(db, "system", "razorpay_platform"));
        if (platSnap.exists()) {
          const platData = platSnap.data();
          keyId = platData?.keyId || platData?.key_id || "";
          keySecret = platData?.keySecret || platData?.key_secret || "";
        }
      } catch (e) {
        console.warn("Could not read system/razorpay_platform from Firestore:", e);
      }
    }

    // Fallback: check business private credentials
    if (!keyId || !keySecret) {
      try {
        const privSnap = await getDoc(doc(db, "businesses", businessId, "settings", "razorpay_private"));
        if (privSnap.exists()) {
          const privData = privSnap.data();
          keyId = privData?.keyId || privData?.key_id || "";
          keySecret = privData?.keySecret || privData?.key_secret || "";
        }
      } catch (e) {
        console.warn("Could not read business razorpay_private:", e);
      }
    }

    if (!keyId || !keySecret) {
      return NextResponse.json(
        { error: "Razorpay credentials not configured. Please configure in system/razorpay_platform." },
        { status: 500 }
      );
    }

    // 2. Calculate exact bed-based SaaS License Fee (₹30/bed) with promo discount
    const beds = Number(totalBeds) || 6;
    const baseAmount = beds * 30; // e.g. ₹180 for 6 beds
    let discountAmount = 0;
    let appliedPromo = null;

    if (promoCode && typeof promoCode === "string") {
      const codeClean = promoCode.trim().toUpperCase();
      try {
        const promoSnap = await getDoc(doc(db, "promos", codeClean));
        if (promoSnap.exists()) {
          const p = promoSnap.data() as any;
          if (p.status === "active") {
            const type = p.type || p.discount?.type || "flat";
            const val = Number(p.value ?? p.discount?.value ?? 0);
            if (type === "percentage") {
              discountAmount = Math.round((baseAmount * val) / 100);
            } else {
              discountAmount = Math.min(baseAmount, val);
            }
            appliedPromo = codeClean;
          }
        } else if (codeClean === "WELCOME50" || codeClean === "ONESTAY50") {
          discountAmount = Math.round(baseAmount * 0.5);
          appliedPromo = codeClean;
        } else if (codeClean === "LAUNCH30" || codeClean === "START30") {
          discountAmount = Math.min(baseAmount, 30);
          appliedPromo = codeClean;
        }
      } catch (e) {
        console.warn("Promo discount lookup error:", e);
      }
    }

    const discountedBase = Math.max(0, baseAmount - discountAmount);
    const gstAmount = Math.round(discountedBase * 0.18);
    const totalAmount = discountedBase + gstAmount;
    const amountInPaise = totalAmount * 100;

    // 3. Create live Razorpay Order via REST API
    const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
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
          totalBeds: beds,
          baseAmount,
          gstAmount,
          totalAmount,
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
      baseAmount,
      discountAmount,
      appliedPromo,
      gstAmount,
      totalAmount,
      razorpayKeyId: keyId,
    });
  } catch (err: any) {
    console.error("Create order route error:", err);
    return NextResponse.json(
      { error: err.message || "Internal server error" },
      { status: 500 }
    );
  }
}
