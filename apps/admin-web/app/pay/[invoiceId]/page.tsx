"use client";

import React, { use, useEffect, useState } from "react";
import Link from "next/link";
import { doc, getDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { CheckCircle2, CreditCard, AlertCircle, Receipt, ArrowRight } from "lucide-react";

export default function HostedInvoicePayPage({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = use(params);
  const [invoice, setInvoice] = useState<any>(null);
  const [sourceType, setSourceType] = useState<"rent_invoice" | "enrollment" | null>(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      try {
        setLoading(true);
        const rentSnap = await getDoc(doc(db, "rentInvoices", invoiceId));
        if (rentSnap.exists()) {
          setInvoice({ id: rentSnap.id, ...rentSnap.data() });
          setSourceType("rent_invoice");
          return;
        }

        const enrSnap = await getDoc(doc(db, "enrollmentRequests", invoiceId));
        if (enrSnap.exists()) {
          setInvoice({ id: enrSnap.id, ...enrSnap.data() });
          setSourceType("enrollment");
          return;
        }
      } catch (err) {
        console.error("Failed to load invoice for payment:", err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [invoiceId]);

  const handlePayViaCashfree = async () => {
    if (!invoice) return;
    if (invoice.cashfreePaymentUrl) {
      window.location.href = invoice.cashfreePaymentUrl;
      return;
    }

    setPaying(true);
    setError(null);
    try {
      const createSession = httpsCallable<any, any>(functions, "createCashfreePaymentSession");
      const res = await createSession(
        sourceType === "enrollment"
          ? { businessId: invoice.businessId, enrollmentRequestId: invoice.id, tenantId: invoice.tenantId }
          : { businessId: invoice.businessId, rentInvoiceId: invoice.id, tenantId: invoice.tenantId }
      );
      if (res?.data?.paymentUrl) {
        window.location.href = res.data.paymentUrl;
        return;
      }
      throw new Error("Could not create Cashfree payment link.");
    } catch (err: any) {
      setError(err?.message || "Sign in to OneStay360 or contact your PG host for the direct Cashfree UPI link.");
    } finally {
      setPaying(false);
    }
  };

  if (loading) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#F8FAFC" }}>
        <p style={{ color: "#64748B", fontSize: "14px", fontWeight: 600 }}>Loading invoice details...</p>
      </div>
    );
  }

  if (!invoice) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#F8FAFC", padding: "20px" }}>
        <div style={{ maxWidth: "440px", width: "100%", background: "#FFFFFF", borderRadius: "16px", padding: "28px", border: "1px solid #E2E8F0", textAlign: "center" }}>
          <AlertCircle size={36} color="#DC2626" style={{ margin: "0 auto 12px" }} />
          <h1 style={{ fontSize: "18px", fontWeight: 800, color: "#0F172A", margin: "0 0 6px 0" }}>Invoice Not Found</h1>
          <p style={{ fontSize: "13px", color: "#64748B", marginBottom: "20px" }}>
            Reference <code>{invoiceId}</code> could not be located. Please request a fresh payment link from your PG host.
          </p>
          <Link href="/tenant" style={{ display: "inline-block", padding: "10px 20px", background: "#059669", color: "#FFFFFF", borderRadius: "10px", fontWeight: 700, textDecoration: "none", fontSize: "13px" }}>
            Go to Resident Portal
          </Link>
        </div>
      </div>
    );
  }

  const amount = Number(invoice.totalAmount || invoice.totalBillAmount || invoice.totalFirstMonth || invoice.amount || invoice.monthlyRent || 0);
  const isPaid = invoice.status === "paid" || invoice.status === "confirmed" || invoice.status === "completed";

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#F8FAFC", padding: "24px" }}>
      <div style={{ maxWidth: "460px", width: "100%", background: "#FFFFFF", borderRadius: "20px", padding: "28px", border: "1px solid #E2E8F0", boxShadow: "0 10px 25px -5px rgba(0,0,0,0.05)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "18px" }}>
          <div style={{ width: "42px", height: "42px", borderRadius: "12px", background: "#ECFDF5", color: "#059669", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Receipt size={22} />
          </div>
          <div>
            <h1 style={{ fontSize: "18px", fontWeight: 800, color: "#0F172A", margin: 0 }}>
              {invoice.propertyName || "OneStay360 PG"}
            </h1>
            <div style={{ fontSize: "12px", color: "#64748B" }}>
              Resident Invoice · {invoice.tenantName || invoice.residentName || "Resident"}
            </div>
          </div>
        </div>

        <div style={{ background: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "12px", padding: "16px", marginBottom: "20px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "13px", marginBottom: "8px" }}>
            <span style={{ color: "#64748B" }}>Reference</span>
            <strong style={{ fontFamily: "monospace", color: "#0F172A" }}>{invoiceId.slice(0, 12).toUpperCase()}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "13px", marginBottom: "8px" }}>
            <span style={{ color: "#64748B" }}>Period</span>
            <strong style={{ color: "#0F172A" }}>{invoice.month || invoice.monthYear || "Active Cycle"}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "16px", paddingTop: "10px", borderTop: "1px dashed #CBD5E1" }}>
            <strong style={{ color: "#0F172A" }}>Amount Due</strong>
            <strong style={{ color: "#059669", fontSize: "20px" }}>₹{amount.toLocaleString("en-IN")}</strong>
          </div>
        </div>

        {error && (
          <div style={{ padding: "10px 12px", background: "#FEF2F2", border: "1px solid #FCA5A5", borderRadius: "10px", color: "#DC2626", fontSize: "12px", marginBottom: "14px" }}>
            {error}
          </div>
        )}

        {isPaid ? (
          <div style={{ padding: "14px", background: "#ECFDF5", border: "1px solid #BBF7D0", borderRadius: "12px", color: "#065F46", fontSize: "13px", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", gap: "8px" }}>
            <CheckCircle2 size={18} /> Invoice Already Paid
          </div>
        ) : (
          <button
            onClick={handlePayViaCashfree}
            disabled={paying}
            style={{
              width: "100%",
              padding: "14px",
              borderRadius: "12px",
              border: "none",
              background: "#059669",
              color: "#FFFFFF",
              fontWeight: 800,
              fontSize: "14px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              opacity: paying ? 0.7 : 1,
            }}
          >
            <CreditCard size={18} />
            {paying ? "Redirecting to Cashfree..." : "Pay via Cashfree UPI"}
            <ArrowRight size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
