import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/firebase";
import { doc, getDoc } from "firebase/firestore";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { businessId, propertyId, totalBeds = 6, purpose = "monthly" } = body || {};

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

    // 2. Calculate exact bed-based SaaS License Fee (₹30/bed + 18% GST)
    const beds = Number(totalBeds) || 6;
    const baseAmount = beds * 30; // ₹180 for 6 beds
    const gstAmount = Math.round(baseAmount * 0.18); // ₹32
    const totalAmount = baseAmount + gstAmount; // ₹212
    const amountInPaise = totalAmount * 100; // 21200 paise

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
