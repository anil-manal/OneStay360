import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/firebase";
import { doc, getDoc, updateDoc, setDoc, serverTimestamp, Timestamp } from "firebase/firestore";
import crypto from "crypto";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { businessId, propertyId, orderId, paymentId, razorpaySignature } = body || {};

    if (!orderId || !paymentId || !razorpaySignature) {
      return NextResponse.json(
        { error: "orderId, paymentId, and razorpaySignature are required" },
        { status: 400 }
      );
    }

    // 1. Fetch Razorpay secret key
    let keySecret = process.env.RAZORPAY_KEY_SECRET || "";

    if (!keySecret) {
      try {
        const platSnap = await getDoc(doc(db, "system", "razorpay_platform"));
        if (platSnap.exists()) {
          keySecret = platSnap.data()?.keySecret || platSnap.data()?.key_secret || "";
        }
      } catch (e) {
        console.warn("Could not read platform secret:", e);
      }
    }

    if (!keySecret && businessId) {
      try {
        const privSnap = await getDoc(doc(db, "businesses", businessId, "settings", "razorpay_private"));
        if (privSnap.exists()) {
          keySecret = privSnap.data()?.keySecret || privSnap.data()?.key_secret || "";
        }
      } catch (e) {
        console.warn("Could not read business secret:", e);
      }
    }

    if (!keySecret) {
      return NextResponse.json(
        { error: "Razorpay secret key not found for verification" },
        { status: 500 }
      );
    }

    // 2. Verify HMAC-SHA256 signature
    const hmac = crypto.createHmac("sha256", keySecret);
    hmac.update(`${orderId}|${paymentId}`);
    const generatedSignature = hmac.digest("hex");

    if (generatedSignature !== razorpaySignature) {
      console.error("Signature mismatch:", { generatedSignature, razorpaySignature });
      return NextResponse.json(
        { error: "Invalid Razorpay payment signature" },
        { status: 400 }
      );
    }

    // 3. Update property billing status in Firestore
    const now = new Date();
    const nextBilling = new Date();
    nextBilling.setDate(now.getDate() + 30);

    if (businessId && propertyId) {
      try {
        const propRef = doc(db, "businesses", businessId, "properties", propertyId);
        await updateDoc(propRef, {
          billingStatus: "paid",
          status: "active",
          lastPaymentId: paymentId,
          nextBillingDate: Timestamp.fromDate(nextBilling),
          updatedAt: serverTimestamp(),
        });
      } catch (pErr) {
        console.warn("Could not update subcollection property:", pErr);
        // Fallback root property
        try {
          const rootPropRef = doc(db, "properties", propertyId);
          await updateDoc(rootPropRef, {
            billingStatus: "paid",
            status: "active",
            lastPaymentId: paymentId,
            nextBillingDate: Timestamp.fromDate(nextBilling),
            updatedAt: serverTimestamp(),
          });
        } catch (rErr) {
          console.warn("Could not update root property:", rErr);
        }
      }

      // 4. Record payment in platform_payments
      try {
        const paymentDocRef = doc(db, "platform_payments", paymentId);
        await setDoc(paymentDocRef, {
          orderId,
          paymentId,
          businessId,
          propertyId,
          status: "captured",
          gateway: "razorpay",
          verified: true,
          verifiedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        });
      } catch (payErr) {
        console.warn("Could not record platform_payments doc:", payErr);
      }
    }

    return NextResponse.json({
      success: true,
      message: "Platform license renewed successfully",
      paymentId,
      orderId,
    });
  } catch (err: any) {
    console.error("Verify payment error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to verify payment" },
      { status: 500 }
    );
  }
}
