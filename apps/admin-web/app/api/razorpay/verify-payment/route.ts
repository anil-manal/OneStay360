import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/firebase";
import { doc, updateDoc, setDoc, serverTimestamp, Timestamp } from "firebase/firestore";
import { getRazorpayCredentials, verifyRazorpaySignature } from "@/lib/razorpay-server";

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

    const creds = await getRazorpayCredentials(businessId);
    if (!creds) {
      return NextResponse.json(
        { error: "Razorpay credentials not found for verification" },
        { status: 500 }
      );
    }

    // 1. Verify HMAC-SHA256 signature
    if (!verifyRazorpaySignature(orderId, paymentId, razorpaySignature, creds.keySecret)) {
      return NextResponse.json(
        { error: "Invalid Razorpay payment signature" },
        { status: 400 }
      );
    }

    // 2. Confirm payment capture state directly with Razorpay REST API
    const authHeader = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString("base64");
    const rzpPayRes = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `Basic ${authHeader}` },
    });

    if (!rzpPayRes.ok) {
      return NextResponse.json(
        { error: "Unable to verify payment status with Razorpay gateway" },
        { status: 502 }
      );
    }

    const paymentDetails = await rzpPayRes.json();
    if (paymentDetails.order_id !== orderId) {
      return NextResponse.json(
        { error: "Payment order ID mismatch" },
        { status: 400 }
      );
    }

    if (paymentDetails.status !== "captured" && paymentDetails.status !== "authorized") {
      return NextResponse.json(
        { error: `Payment not captured (status: ${paymentDetails.status})` },
        { status: 400 }
      );
    }

    // 3. Best-effort Firestore license record update for advance extensions
    // (Primary activation & due invoices should run via confirmActivationPayment Cloud Function)
    const now = new Date();
    const nextBilling = new Date();
    nextBilling.setDate(now.getDate() + 30);

    if (businessId && propertyId) {
      try {
        await updateDoc(doc(db, "businesses", businessId, "properties", propertyId), {
          billingStatus: "paid",
          status: "active",
          lastPaymentId: paymentId,
          nextBillingDate: Timestamp.fromDate(nextBilling),
          updatedAt: serverTimestamp(),
        });
      } catch (_) {
        try {
          await updateDoc(doc(db, "properties", propertyId), {
            billingStatus: "paid",
            status: "active",
            lastPaymentId: paymentId,
            nextBillingDate: Timestamp.fromDate(nextBilling),
            updatedAt: serverTimestamp(),
          });
        } catch (rErr) {
          console.warn("Could not update property billing status directly:", rErr);
        }
      }

      try {
        await setDoc(doc(db, "platform_payments", paymentId), {
          orderId,
          paymentId,
          businessId,
          propertyId,
          amount: Number(paymentDetails.amount || 0) / 100,
          status: paymentDetails.status,
          gateway: "razorpay",
          verified: true,
          verifiedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        });
      } catch (payErr) {
        console.warn("platform_payments client write skipped (server-owned rule):", payErr);
      }
    }

    return NextResponse.json({
      success: true,
      message: "Platform license renewed successfully",
      paymentId,
      orderId,
      amountPaid: Number(paymentDetails.amount || 0) / 100,
    });
  } catch (err: any) {
    console.error("Verify payment error:", err);
    return NextResponse.json(
      { error: err.message || "Failed to verify payment" },
      { status: 500 }
    );
  }
}
