"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { fetchBusinessProperties, PropertyData } from "@/lib/data-service";
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  AlertCircle,
  Tag,
  CreditCard,
  ShieldCheck,
  Sparkles,
  Calendar,
  Building,
} from "lucide-react";

function CheckoutContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user, userProfile } = useAuth();
  const businessId = userProfile?.businessId || "BUS0000001";

  const paramPropertyId = searchParams.get("propertyId") || "";
  const paramPurpose = (searchParams.get("purpose") as "monthly" | "activation") || "monthly";
  const paramInvoiceId = searchParams.get("invoiceId") || "";

  const [property, setProperty] = useState<PropertyData | null>(null);
  const [purpose, setPurpose] = useState<"monthly" | "activation">(paramPurpose);
  const [unpaidInvoiceId, setUnpaidInvoiceId] = useState<string | null>(paramInvoiceId || null);
  const [useCloudEngine, setUseCloudEngine] = useState(false);
  const [serverQuote, setServerQuote] = useState<{
    pricePerBed: number;
    planName: string;
    baseAmount: number;
    discountAmount: number;
    gstAmount: number;
    totalAmount: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [promoCode, setPromoCode] = useState("");
  const [appliedPromo, setAppliedPromo] = useState<string | null>(null);
  const [discountAmount, setDiscountAmount] = useState(0);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [processingPayment, setProcessingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);

  // Load property, unpaid invoice status, and initial quote
  useEffect(() => {
    async function loadData() {
      try {
        setLoading(true);
        const props = await fetchBusinessProperties(businessId);
        if (props.length > 0) {
          const matched = props.find((p) => p.id === paramPropertyId || p.propertyId === paramPropertyId);
          const targetProp = matched || props[0];
          setProperty(targetProp);

          const effectivePurpose: "monthly" | "activation" =
            targetProp.status !== "active" ? "activation" : paramPurpose;
          setPurpose(effectivePurpose);

          let foundInvoiceId = paramInvoiceId || null;
          if (effectivePurpose === "monthly" && !foundInvoiceId && user) {
            try {
              const invSnap = await getDocs(
                query(
                  collection(db, "billing_invoices"),
                  where("businessId", "==", businessId),
                  where("propertyId", "==", targetProp.id),
                  where("status", "in", ["issued", "due", "grace", "past_due"]),
                  limit(1)
                )
              );
              if (!invSnap.empty) {
                foundInvoiceId = invSnap.docs[0].id;
              }
            } catch (invErr) {
              console.warn("Could not query billing_invoices:", invErr);
            }
          }
          setUnpaidInvoiceId(foundInvoiceId);

          const canUseCloudFn = Boolean(user && (effectivePurpose === "activation" || foundInvoiceId));
          setUseCloudEngine(canUseCloudFn);

          if (canUseCloudFn) {
            try {
              const quoteFn = httpsCallable<any, any>(functions, "createCheckoutQuote");
              const res = await quoteFn({
                businessId,
                propertyId: targetProp.id,
                purpose: effectivePurpose,
                invoiceId: foundInvoiceId || undefined,
              });
              const q = res?.data;
              if (q) {
                setServerQuote({
                  pricePerBed: Number(q.plan?.pricePerBedInr || 30),
                  planName: q.plan?.name || "Standard SaaS Plan",
                  baseAmount: Number(q.baseAmount || 0),
                  discountAmount: Number(q.discountAmount || 0),
                  gstAmount: 0,
                  totalAmount: Number(q.finalAmount || 0),
                });
              }
            } catch (cfErr) {
              console.warn("Cloud checkout quote unavailable, using API quote:", cfErr);
              setUseCloudEngine(false);
            }
          } else {
            try {
              const qRes = await fetch("/api/razorpay/quote", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  businessId,
                  propertyId: targetProp.id,
                  includeGst: true,
                }),
              });
              if (qRes.ok) {
                const q = await qRes.json();
                setServerQuote({
                  pricePerBed: Number(q.pricePerBed || 30),
                  planName: q.planName || "Standard SaaS Plan",
                  baseAmount: Number(q.baseAmount || 0),
                  discountAmount: Number(q.discountAmount || 0),
                  gstAmount: Number(q.gstAmount || 0),
                  totalAmount: Number(q.totalAmount || 0),
                });
              }
            } catch (_) {}
          }
        }
      } catch (err) {
        console.error("Failed to load property:", err);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [businessId, paramPropertyId, paramPurpose, paramInvoiceId, user]);

  const totalBeds = property?.totalBeds || 6;
  const pricePerBed = serverQuote?.pricePerBed ?? 30;
  const planName = serverQuote?.planName ?? "Standard SaaS Plan";
  const baseAmount = serverQuote?.baseAmount ?? totalBeds * pricePerBed;
  const effectiveDiscount = serverQuote ? serverQuote.discountAmount : discountAmount;
  const discountedBase = Math.max(0, baseAmount - effectiveDiscount);
  const gstAmount = serverQuote ? serverQuote.gstAmount : Math.round(discountedBase * 0.18);
  const totalAmount = serverQuote ? serverQuote.totalAmount : discountedBase + gstAmount;

  const isDue =
    property?.billingStatus === "due" ||
    property?.billingStatus === "grace" ||
    property?.billingStatus === "past_due";

  // Calculate next billing date text (matching Flutter _nextBillingDateText)
  const nextBillingDateText = () => {
    const next = new Date();
    next.setDate(next.getDate() + 30);
    const y = next.getFullYear();
    const m = String(next.getMonth() + 1).padStart(2, "0");
    const d = String(next.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  };

  // Server-backed promo validation (Cloud Function quote or /api/razorpay/quote)
  const handleApplyPromo = async () => {
    if (!property) return;
    const cleanCode = promoCode.trim().toUpperCase();

    setQuoteLoading(true);
    setPromoError(null);

    try {
      if (useCloudEngine && user) {
        const quoteFn = httpsCallable<any, any>(functions, "createCheckoutQuote");
        const res = await quoteFn({
          businessId,
          propertyId: property.id,
          purpose,
          promoCode: cleanCode || undefined,
          invoiceId: unpaidInvoiceId || undefined,
        });
        const q = res?.data;
        setServerQuote({
          pricePerBed: Number(q.plan?.pricePerBedInr || 30),
          planName: q.plan?.name || "Standard SaaS Plan",
          baseAmount: Number(q.baseAmount || baseAmount),
          discountAmount: Number(q.discountAmount || 0),
          gstAmount: 0,
          totalAmount: Number(q.finalAmount || baseAmount),
        });
        setDiscountAmount(Number(q.discountAmount || 0));
        setAppliedPromo(cleanCode ? q.promo?.code || cleanCode : null);
      } else {
        const qRes = await fetch("/api/razorpay/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessId,
            propertyId: property.id,
            promoCode: cleanCode || undefined,
            includeGst: true,
          }),
        });
        const qData = await qRes.json();
        if (!qRes.ok) {
          throw new Error(qData?.error || "Promo code not valid or expired");
        }
        setServerQuote({
          pricePerBed: Number(qData.pricePerBed || 30),
          planName: qData.planName || "Standard SaaS Plan",
          baseAmount: Number(qData.baseAmount || baseAmount),
          discountAmount: Number(qData.discountAmount || 0),
          gstAmount: Number(qData.gstAmount || 0),
          totalAmount: Number(qData.totalAmount || baseAmount),
        });
        setDiscountAmount(Number(qData.discountAmount || 0));
        setAppliedPromo(qData.appliedPromo || null);
      }
    } catch (e: any) {
      setPromoError(e?.message || "Promo not valid");
      setAppliedPromo(null);
      setDiscountAmount(0);
    } finally {
      setQuoteLoading(false);
    }
  };

  // Load Razorpay SDK
  const loadRazorpaySDK = (): Promise<boolean> => {
    return new Promise((resolve) => {
      if (typeof window === "undefined") return resolve(false);
      if ((window as any).Razorpay) return resolve(true);
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  };

  // Create Order and launch Razorpay checkout
  const handleCreateOrderAndPay = async () => {
    if (!property) return;
    setProcessingPayment(true);
    setPaymentError(null);

    try {
      const isLoaded = await loadRazorpaySDK();
      if (!isLoaded) {
        throw new Error("Unable to load Razorpay payment SDK. Please check your internet connection.");
      }

      let orderData: any = null;

      if (useCloudEngine && user) {
        const createOrderFn = httpsCallable<any, any>(functions, "createActivationOrder");
        const fnRes = await createOrderFn({
          businessId,
          propertyId: property.id,
          purpose,
          promoCode: appliedPromo || undefined,
          clientFinalAmount: totalAmount,
          invoiceId: unpaidInvoiceId || undefined,
        });
        orderData = fnRes?.data;
      } else {
        // 1. Call /api/razorpay/create-order (server computes authoritative bed count & total)
        const orderRes = await fetch("/api/razorpay/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessId,
            propertyId: property.id,
            purpose,
            promoCode: appliedPromo || undefined,
            includeGst: true,
          }),
        });

        const contentType = orderRes.headers.get("content-type") || "";
        if (!contentType.includes("application/json")) {
          throw new Error("Payment server returned an invalid response. Please retry in a moment.");
        }

        orderData = await orderRes.json();
        if (!orderRes.ok || !orderData?.orderId || !orderData?.razorpayKeyId) {
          throw new Error(orderData?.error || "Could not initialize Razorpay order from server.");
        }
      }

      // 2. Open live Razorpay modal with Flutter-matching options
      const options = {
        key: orderData.razorpayKeyId,
        amount: orderData.amount, // in paise
        currency: orderData.currency || "INR",
        name: "OneStay360",
        description: `${property.name} · ${purpose === "monthly" ? "Monthly Subscription" : "Activation"} (₹30/bed)`,
        order_id: orderData.orderId,
        method: {
          upi: true,
          card: true,
          netbanking: true,
          wallet: false,
        },
        prefill: {
          name: userProfile?.displayName || "",
          email: userProfile?.email || "",
          contact: userProfile?.phoneNumber || "",
        },
        notes: {
          businessId,
          propertyId: property.id,
          purpose,
          platformFee: "₹30/bed/month",
        },
        theme: {
          color: "#0D9488", // App Teal Primary Color
        },
        modal: {
          ondismiss: function () {
            setProcessingPayment(false);
          },
        },
        handler: async function (response: any) {
          try {
            setProcessingPayment(true);
            if (useCloudEngine && user) {
              const confirmFn = httpsCallable<any, any>(functions, "confirmActivationPayment");
              await confirmFn({
                orderId: response.razorpay_order_id,
                paymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature,
              });
            } else {
              // 3. Confirm with /api/razorpay/verify-payment
              const verifyRes = await fetch("/api/razorpay/verify-payment", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  businessId,
                  propertyId: property.id,
                  orderId: response.razorpay_order_id,
                  paymentId: response.razorpay_payment_id,
                  razorpaySignature: response.razorpay_signature,
                }),
              });

              const verifyData = await verifyRes.json();
              if (!verifyRes.ok) {
                throw new Error(verifyData?.error || "Payment signature verification failed.");
              }
            }

            setPaymentId(response.razorpay_payment_id);
            setOrderId(response.razorpay_order_id);
            setPaymentSuccess(true);
          } catch (confErr: any) {
            console.error("Payment confirmation failed:", confErr);
            setPaymentError(confErr.message || "Payment confirmation failed on server.");
          } finally {
            setProcessingPayment(false);
          }
        },
      };

      const rzp = new (window as any).Razorpay(options);
      rzp.on("payment.failed", function (response: any) {
        console.error("Razorpay payment failed:", response.error);
        setPaymentError(response.error?.description || "Payment was declined or cancelled.");
        setProcessingPayment(false);
      });
      rzp.open();
    } catch (err: any) {
      console.error("Checkout initiation error:", err);
      setPaymentError(err.message || "Failed to launch Razorpay gateway.");
      setProcessingPayment(false);
    }
  };

  if (loading) {
    return (
      <div style={{ padding: "40px 20px", textAlign: "center" }}>
        <div style={{ display: "inline-block", width: "32px", height: "32px", border: "3px solid #E2E8F0", borderTopColor: "#0D9488", borderRadius: "50%", animation: "spin 1s linear infinite" }} />
        <p style={{ marginTop: "12px", color: "#64748B", fontSize: "14px" }}>Loading checkout details...</p>
      </div>
    );
  }

  if (!property) {
    return (
      <div style={{ maxWidth: "560px", margin: "40px auto", padding: "24px", background: "#FFFFFF", borderRadius: "16px", border: "1px solid #E2E8F0", textAlign: "center" }}>
        <AlertCircle size={40} color="#DC2626" style={{ margin: "0 auto 12px" }} />
        <h2 style={{ fontSize: "18px", fontWeight: 800, color: "#0F172A" }}>No Property Selected</h2>
        <p style={{ color: "#64748B", fontSize: "13px", marginBottom: "20px" }}>Please select a property from your billing ledger.</p>
        <Link href="/business/billing" style={{ display: "inline-block", padding: "10px 20px", background: "#0D9488", color: "#FFFFFF", borderRadius: "10px", fontWeight: 700, textDecoration: "none" }}>
          Return to Billing
        </Link>
      </div>
    );
  }

  // Success Screen (Matching App Success State)
  if (paymentSuccess) {
    return (
      <div style={{ maxWidth: "560px", margin: "24px auto", padding: "32px 24px", background: "#FFFFFF", borderRadius: "20px", boxShadow: "0 10px 25px -5px rgba(0,0,0,0.06)", border: "1px solid #E2E8F0", textAlign: "center" }}>
        <div style={{ width: "64px", height: "64px", borderRadius: "50%", background: "#DCFCE7", color: "#16A34A", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 16px auto" }}>
          <CheckCircle2 size={36} />
        </div>
        <h2 style={{ fontSize: "22px", fontWeight: 800, color: "#0F172A", margin: "0 0 6px 0" }}>
          Payment Confirmed!
        </h2>
        <p style={{ fontSize: "14px", color: "#64748B", margin: "0 0 20px 0" }}>
          {property.name} platform software license is now active for the next 30 days.
        </p>

        <div style={{ background: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "12px", padding: "16px", textAlign: "left", marginBottom: "24px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "13px" }}>
            <span style={{ color: "#64748B" }}>Property:</span>
            <strong style={{ color: "#0F172A" }}>{property.name}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "13px" }}>
            <span style={{ color: "#64748B" }}>Amount Paid:</span>
            <strong style={{ color: "#059669" }}>₹{totalAmount.toLocaleString("en-IN")}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "13px" }}>
            <span style={{ color: "#64748B" }}>Next Billing Date:</span>
            <strong style={{ color: "#0F172A" }}>{nextBillingDateText()}</strong>
          </div>
          {paymentId && (
            <div style={{ display: "flex", justifyContent: "space-between", paddingTop: "8px", borderTop: "1px dashed #CBD5E1", fontSize: "12px" }}>
              <span style={{ color: "#64748B" }}>Razorpay Payment ID:</span>
              <strong style={{ fontFamily: "monospace", color: "#334155" }}>{paymentId}</strong>
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: "10px", justifyContent: "center", flexWrap: "wrap" }}>
          <Link
            href={`/business/property/${property.id}?tab=license`}
            style={{
              padding: "12px 24px",
              background: "#0D9488",
              color: "#FFFFFF",
              borderRadius: "12px",
              fontWeight: 700,
              fontSize: "14px",
              textDecoration: "none",
            }}
          >
            Return to Property License
          </Link>
          <Link
            href="/business/properties"
            style={{
              padding: "12px 20px",
              background: "#F1F5F9",
              color: "#475569",
              borderRadius: "12px",
              fontWeight: 700,
              fontSize: "14px",
              textDecoration: "none",
            }}
          >
            View Properties
          </Link>
        </div>
      </div>
    );
  }

  // App-Matching Checkout Screen
  return (
    <div style={{ maxWidth: "560px", margin: "0 auto", paddingBottom: "60px" }}>
      {/* Top Header / Back Button */}
      <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "20px" }}>
        <button
          onClick={() => router.back()}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: "38px",
            height: "38px",
            borderRadius: "10px",
            border: "1px solid #E2E8F0",
            background: "#FFFFFF",
            cursor: "pointer",
            color: "#334155",
          }}
        >
          <ArrowLeft size={18} />
        </button>
        <div>
          <h1 style={{ fontSize: "22px", fontWeight: 800, color: "#0F172A", margin: 0 }}>
            Checkout
          </h1>
          <p style={{ fontSize: "12px", color: "#64748B", margin: 0 }}>
            OneStay360 SaaS Platform Software Subscription
          </p>
        </div>
      </div>

      {/* Due / Advance Status Banner */}
      {!isDue ? (
        <div
          style={{
            padding: "12px 16px",
            background: "#F0FDF4",
            border: "1px solid #BBF7D0",
            borderRadius: "14px",
            fontSize: "12px",
            color: "#166534",
            marginBottom: "16px",
            display: "flex",
            gap: "10px",
            alignItems: "flex-start",
          }}
        >
          <CheckCircle2 size={16} color="#16A34A" style={{ marginTop: "2px", flexShrink: 0 }} />
          <div>
            <strong style={{ display: "block", marginBottom: "2px" }}>Currently Active & Paid:</strong>
            Your subscription is in good standing. This transaction is an <strong>Advance Extension</strong> that extends validity by +30 days (next renewal: {nextBillingDateText()}).
          </div>
        </div>
      ) : (
        <div
          style={{
            padding: "12px 16px",
            background: "#FEF3C7",
            border: "1px solid #FDE68A",
            borderRadius: "14px",
            fontSize: "12px",
            color: "#92400E",
            marginBottom: "16px",
            display: "flex",
            gap: "10px",
            alignItems: "flex-start",
          }}
        >
          <AlertCircle size={16} color="#D97706" style={{ marginTop: "2px", flexShrink: 0 }} />
          <div>
            <strong>Renewal Invoice Due:</strong> Please complete your monthly software license payment to maintain uninterrupted platform services.
          </div>
        </div>
      )}

      {/* 1. Header Card (_buildHeader in Flutter) */}
      <div
        style={{
          background: "#FFFFFF",
          borderRadius: "16px",
          padding: "20px",
          border: "1px solid #E2E8F0",
          boxShadow: "0 4px 6px -1px rgba(0,0,0,0.03)",
          marginBottom: "14px",
        }}
      >
        <h2 style={{ fontSize: "20px", fontWeight: 800, color: "#0F172A", margin: "0 0 4px 0" }}>
          {property.name}
        </h2>
        <div style={{ fontSize: "13px", color: "#64748B", marginBottom: "14px" }}>
          {property.businessName || "OneStay Partner Business"} · {property.city}
        </div>

        {/* Plan pill inside header */}
        <div
          style={{
            background: "#E7F7F2",
            borderRadius: "12px",
            padding: "12px 14px",
            display: "flex",
            alignItems: "center",
            gap: "12px",
          }}
        >
          <div
            style={{
              width: "36px",
              height: "36px",
              borderRadius: "10px",
              background: "#CCFBF1",
              color: "#0D9488",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Award size={20} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: "14px", color: "#0F172A" }}>
              {planName}
            </div>
            <div style={{ fontSize: "12px", color: "#475569" }}>
              ₹{pricePerBed} per bed · {totalBeds} beds
            </div>
          </div>
        </div>
      </div>

      {/* 2. Promo Code Card (_buildPromoCard in Flutter) */}
      <div
        style={{
          background: "#FFFFFF",
          borderRadius: "16px",
          padding: "18px 20px",
          border: "1px solid #E2E8F0",
          boxShadow: "0 4px 6px -1px rgba(0,0,0,0.03)",
          marginBottom: "14px",
        }}
      >
        <div style={{ fontWeight: 700, fontSize: "14px", color: "#0F172A", marginBottom: "10px", display: "flex", alignItems: "center", gap: "6px" }}>
          <Tag size={15} color="#0D9488" /> Promo code
        </div>
        <div style={{ display: "flex", gap: "10px" }}>
          <input
            type="text"
            placeholder="Add a promo (optional)"
            value={promoCode}
            onChange={(e) => setPromoCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleApplyPromo();
            }}
            style={{
              flex: 1,
              padding: "10px 14px",
              borderRadius: "12px",
              border: `1px solid ${promoError ? "#FCA5A5" : appliedPromo ? "#86EFAC" : "#CBD5E1"}`,
              fontSize: "13px",
              outline: "none",
              textTransform: "uppercase",
            }}
          />
          <button
            onClick={handleApplyPromo}
            disabled={quoteLoading}
            style={{
              padding: "10px 20px",
              background: "#0D9488",
              color: "#FFFFFF",
              border: "none",
              borderRadius: "12px",
              fontWeight: 700,
              fontSize: "13px",
              cursor: "pointer",
              minWidth: "75px",
            }}
          >
            {quoteLoading ? "..." : "Apply"}
          </button>
        </div>
        {promoError && (
          <div style={{ marginTop: "8px", fontSize: "12px", color: "#DC2626" }}>
            {promoError}
          </div>
        )}
        {appliedPromo && (
          <div style={{ marginTop: "8px", fontSize: "12px", color: "#16A34A", fontWeight: 600 }}>
            ✓ Promo code {appliedPromo} applied (-₹{effectiveDiscount})
          </div>
        )}
      </div>

      {/* 3. Summary Card (_buildSummaryCard in Flutter) */}
      <div
        style={{
          background: "#FFFFFF",
          borderRadius: "16px",
          padding: "18px 20px",
          border: "1px solid #E2E8F0",
          boxShadow: "0 4px 6px -1px rgba(0,0,0,0.03)",
          marginBottom: "14px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
          <span style={{ fontSize: "16px", fontWeight: 700, color: "#0F172A" }}>
            {purpose === "monthly" ? "Monthly Billing" : "Property Activation"}
          </span>
          <span
            style={{
              background: "#ECFDF3",
              color: "#15803D",
              fontWeight: 700,
              fontSize: "12px",
              padding: "4px 10px",
              borderRadius: "10px",
            }}
          >
            Standard Plan
          </span>
        </div>
        <div style={{ fontSize: "13px", color: "#64748B" }}>
          ₹{pricePerBed} × {totalBeds} beds / month
        </div>
      </div>

      {/* 4. Amount Card (_buildAmountCard in Flutter) */}
      <div
        style={{
          background: "#FFFFFF",
          borderRadius: "16px",
          padding: "20px",
          border: "1px solid #E2E8F0",
          boxShadow: "0 4px 6px -1px rgba(0,0,0,0.03)",
          marginBottom: "16px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "10px", fontSize: "14px", color: "#334155" }}>
          <span>Base amount</span>
          <span style={{ fontWeight: 600 }}>₹{baseAmount.toLocaleString("en-IN")}</span>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "10px", fontSize: "14px", color: "#334155" }}>
          <span>Discount</span>
          <span style={{ fontWeight: 600, color: effectiveDiscount > 0 ? "#16A34A" : "#64748B" }}>
            {effectiveDiscount > 0 ? `-₹${effectiveDiscount}` : "—"}
          </span>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "10px", fontSize: "14px", color: "#334155" }}>
          <span>{useCloudEngine ? "Tax / GST" : "GST (18%)"}</span>
          <span style={{ fontWeight: 600 }}>{useCloudEngine ? "Included" : `₹${gstAmount}`}</span>
        </div>

        <div style={{ height: "1px", background: "#E2E8F0", margin: "14px 0" }} />

        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "12px", fontSize: "16px" }}>
          <strong style={{ color: "#0F172A" }}>Payable</strong>
          <strong style={{ color: "#0D9488", fontSize: "18px" }}>
            ₹{totalAmount.toLocaleString("en-IN")}
          </strong>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "13px", color: "#64748B", paddingTop: "8px", borderTop: "1px dashed #E2E8F0" }}>
          <span>Next billing date</span>
          <span style={{ fontWeight: 600, color: "#334155" }}>{nextBillingDateText()}</span>
        </div>
      </div>

      {/* Payment Gateway Supported Options */}
      <div
        style={{
          background: "#F8FAFC",
          borderRadius: "14px",
          padding: "14px 16px",
          border: "1px solid #E2E8F0",
          marginBottom: "20px",
          fontSize: "12px",
          color: "#475569",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 700, color: "#0F172A", marginBottom: "4px" }}>
          <CreditCard size={15} color="#0D9488" /> Supported Payment Methods (Razorpay)
        </div>
        <div>
          UPI (Google Pay, PhonePe, Paytm, BHIM) · Credit / Debit Cards · Netbanking (50+ banks).
        </div>
      </div>

      {paymentError && (
        <div style={{ padding: "12px 16px", background: "#FEF2F2", border: "1px solid #FCA5A5", borderRadius: "12px", fontSize: "13px", color: "#DC2626", marginBottom: "16px", display: "flex", alignItems: "center", gap: "8px" }}>
          <AlertCircle size={16} style={{ flexShrink: 0 }} />
          <span>{paymentError}</span>
        </div>
      )}

      {/* 5. Pay Button (_buildPayButton in Flutter) */}
      <button
        onClick={handleCreateOrderAndPay}
        disabled={processingPayment || quoteLoading}
        style={{
          width: "100%",
          padding: "16px",
          background: "#0D9488",
          color: "#FFFFFF",
          border: "none",
          borderRadius: "14px",
          fontWeight: 800,
          fontSize: "15px",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "8px",
          opacity: processingPayment || quoteLoading ? 0.7 : 1,
          boxShadow: "0 4px 6px -1px rgba(13, 148, 136, 0.25)",
        }}
      >
        {processingPayment ? (
          <>
            <div style={{ width: "18px", height: "18px", border: "2px solid #FFFFFF", borderTopColor: "transparent", borderRadius: "50%", animation: "spin 1s linear infinite" }} />
            Processing with Razorpay...
          </>
        ) : (
          <>
            <CreditCard size={18} />
            {purpose === "monthly"
              ? isDue
                ? "Pay Invoice"
                : "Pay Advance Extension"
              : "Pay & Activate"}
          </>
        )}
      </button>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "6px", marginTop: "14px", fontSize: "11px", color: "#94A3B8" }}>
        <ShieldCheck size={14} color="#0D9488" /> 256-bit SSL encrypted · Verified by Razorpay Live Gateway
      </div>
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={<div style={{ padding: "40px", textAlign: "center" }}>Loading checkout...</div>}>
      <CheckoutContent />
    </Suspense>
  );
}
