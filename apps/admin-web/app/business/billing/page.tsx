"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { fetchBusinessProperties, PropertyData } from "@/lib/data-service";
import { collection, getDocs, query, where } from "firebase/firestore";
import { db, functions } from "@/lib/firebase";
import { httpsCallable } from "firebase/functions";
import {
  Receipt,
  Download,
  Send,
  Plus,
  CheckCircle2,
  Clock,
  AlertCircle,
  Zap,
  CreditCard,
  Banknote,
  Search,
  Filter,
  ExternalLink,
  ChevronRight,
  Printer,
  Sparkles,
} from "lucide-react";

interface InvoiceItem {
  id: string;
  invoiceNumber: string;
  residentName: string;
  residentPhone: string;
  propertyName: string;
  roomBed: string;
  month: string;
  baseRent: number;
  electricityUnits: number;
  electricityRate: number;
  electricityTotal: number;
  amenityFees: number;
  totalAmount: number;
  status: "paid" | "pending" | "overdue";
  paymentMethod?: "CASHFREE_UPI" | "CASH_OFFLINE" | "NEFT_RTGS";
  paymentRef?: string;
  paidAt?: string;
  dueDate: string;
}

export default function BusinessBillingPage() {
  const { userProfile } = useAuth();
  const businessId = userProfile?.businessId || "BUS0000001";
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [properties, setProperties] = useState<PropertyData[]>([]);
  const [activeTab, setActiveTab] = useState<"collections" | "platform_license">("collections");
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "paid" | "pending" | "overdue">("all");
  const [selectedPropertyFilter, setSelectedPropertyFilter] = useState("all");

  // Platform License live Razorpay state
  const [licenseModalProperty, setLicenseModalProperty] = useState<PropertyData | null>(null);
  const [isRenewingLicense, setIsRenewingLicense] = useState(false);
  const [licenseRenewSuccess, setLicenseRenewSuccess] = useState(false);
  const [renewalPaymentId, setRenewalPaymentId] = useState<string | null>(null);
  const [renewalOrderId, setRenewalOrderId] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);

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

  const handleRazorpayLivePay = async () => {
    if (!licenseModalProperty) return;
    setIsRenewingLicense(true);
    setPaymentError(null);

    try {
      const isLoaded = await loadRazorpaySDK();
      if (!isLoaded) {
        throw new Error("Unable to load Razorpay payment SDK. Please check your internet connection.");
      }

      // 1. Call API /api/razorpay/create-order
      const orderRes = await fetch("/api/razorpay/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessId,
          propertyId: licenseModalProperty.id,
          totalBeds: licenseModalProperty.totalBeds || 6,
          purpose: "monthly",
        }),
      });

      const orderContentType = orderRes.headers.get("content-type") || "";
      if (!orderContentType.includes("application/json")) {
        throw new Error("Payment server returned an unexpected format. Please refresh the page and try again.");
      }

      const orderData = await orderRes.json();
      if (!orderRes.ok || !orderData?.orderId || !orderData?.razorpayKeyId) {
        throw new Error(orderData?.error || "Could not initialize Razorpay order from server.");
      }

      // 2. Open live Razorpay modal
      const options = {
        key: orderData.razorpayKeyId,
        amount: orderData.amount, // in paise
        currency: orderData.currency || "INR",
        name: "OneStay360",
        description: `${licenseModalProperty.name} - Platform SaaS Subscription (₹30/bed)`,
        order_id: orderData.orderId,
        handler: async function (response: any) {
          try {
            setIsRenewingLicense(true);
            // 3. Confirm with /api/razorpay/verify-payment
            const verifyRes = await fetch("/api/razorpay/verify-payment", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                businessId,
                propertyId: licenseModalProperty.id,
                orderId: response.razorpay_order_id,
                paymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature,
              }),
            });

            const verifyContentType = verifyRes.headers.get("content-type") || "";
            if (!verifyContentType.includes("application/json")) {
              throw new Error("Payment verification server returned non-JSON. Please contact support.");
            }

            const verifyData = await verifyRes.json();
            if (!verifyRes.ok) {
              throw new Error(verifyData?.error || "Payment signature verification failed.");
            }

            setRenewalPaymentId(response.razorpay_payment_id);
            setRenewalOrderId(response.razorpay_order_id);
            setLicenseRenewSuccess(true);

            // Refresh properties in background
            const refreshedProps = await fetchBusinessProperties(businessId);
            setProperties(refreshedProps);
          } catch (confErr: any) {
            console.error("Payment confirmation failed:", confErr);
            setPaymentError(confErr.message || "Payment confirmation failed on server.");
          } finally {
            setIsRenewingLicense(false);
          }
        },
        prefill: {
          name: userProfile?.displayName || "",
          email: userProfile?.email || "",
          contact: userProfile?.phoneNumber || "",
        },
        notes: {
          businessId,
          propertyId: licenseModalProperty.id,
          platformFee: "₹30/bed/month",
        },
        theme: {
          color: "#059669",
        },
        modal: {
          ondismiss: function () {
            setIsRenewingLicense(false);
          },
        },
      };

      const rzp = new (window as any).Razorpay(options);
      rzp.on("payment.failed", function (response: any) {
        console.error("Razorpay payment failed:", response.error);
        setPaymentError(response.error?.description || "Payment was declined or cancelled.");
        setIsRenewingLicense(false);
      });
      rzp.open();
    } catch (err: any) {
      console.error("Razorpay initiation error:", err);
      setPaymentError(err.message || "Failed to launch Razorpay gateway.");
      setIsRenewingLicense(false);
    }
  };

  useEffect(() => {
    async function loadInvoices() {
      try {
        setLoading(true);
        const invList: InvoiceItem[] = [];

        // 1. Fetch properties to calculate bed count and electricity policies
        try {
          const props = await fetchBusinessProperties(businessId);
          setProperties(props);
        } catch (pErr) {
          console.warn("Could not load properties:", pErr);
        }

        // 2. Fetch from enrollmentRequests where businessId matches and bill/rent was generated
        try {
          const enrSnap = await getDocs(collection(db, "enrollmentRequests"));
          enrSnap.forEach((d) => {
            const dat = d.data();
            if (dat.businessId === businessId && (dat.status === "confirmed" || dat.status === "completed" || dat.billSentAt)) {
              invList.push({
                id: d.id,
                invoiceNumber: `INV-${d.id.slice(0, 8).toUpperCase()}`,
                residentName: dat.tenantName || "Resident",
                residentPhone: dat.tenantPhone || "No Phone",
                propertyName: dat.propertyName || "Ram Nivas PG",
                roomBed: `Room ${dat.roomNumber || "101"} • Bed ${dat.bedNumber || "1"}`,
                month: "Active Lease Cycle",
                baseRent: dat.monthlyRent || 7000,
                electricityUnits: 0,
                electricityRate: 10,
                electricityTotal: 0,
                amenityFees: dat.maintenanceAmount || 0,
                totalAmount: dat.totalBillAmount || dat.totalFirstMonth || dat.monthlyRent || 7000,
                status: dat.status === "confirmed" ? "paid" : "pending",
                paymentMethod: dat.paymentMode === "upi_manual" ? "CASHFREE_UPI" : "CASH_OFFLINE",
                paymentRef: dat.transactionId || undefined,
                paidAt: dat.confirmedAt?.toDate ? dat.confirmedAt.toDate().toLocaleDateString() : undefined,
                dueDate: "5th of month",
              });
            }
          });
        } catch (e) {
          console.warn("Could not load enrollment bills:", e);
        }

        setInvoices(invList);
      } catch (err) {
        console.error("Error loading billing data:", err);
      } finally {
        setLoading(false);
      }
    }
    loadInvoices();
  }, [businessId]);

  // Modals
  const [cashModalInvoice, setCashModalInvoice] = useState<InvoiceItem | null>(null);
  const [cashReceiptNote, setCashReceiptNote] = useState("");
  const [isCashSubmitting, setIsCashSubmitting] = useState(false);

  const [linkCopiedId, setLinkCopiedId] = useState<string | null>(null);
  const [bulkDispatchDone, setBulkDispatchDone] = useState(false);

  // Financial aggregates (Tenant Rent Ledger)
  const totalBilled = invoices.reduce((s, i) => s + i.totalAmount, 0);
  const totalRealized = invoices
    .filter((i) => i.status === "paid")
    .reduce((s, i) => s + i.totalAmount, 0);
  const totalPending = invoices
    .filter((i) => i.status === "pending" || i.status === "overdue")
    .reduce((s, i) => s + i.totalAmount, 0);
  const onlineCollected = invoices
    .filter((i) => i.status === "paid" && i.paymentMethod === "CASHFREE_UPI")
    .reduce((s, i) => s + i.totalAmount, 0);
  const cashCollected = invoices
    .filter((i) => i.status === "paid" && i.paymentMethod === "CASH_OFFLINE")
    .reduce((s, i) => s + i.totalAmount, 0);

  // OneStay360 SaaS Platform License Calculations (₹30/bed/month flat)
  const totalBedsCount = properties.length > 0
    ? properties.reduce((s, p) => s + (p.totalBeds || 0), 0)
    : 6;
  const pricePerBedInr = 30; // Flat SaaS Platform fee: ₹30/bed/month
  const monthlyPlatformSaaS = totalBedsCount * pricePerBedInr;
  const platformGstAmount = Math.round(monthlyPlatformSaaS * 0.18);
  const totalPlatformPayable = monthlyPlatformSaaS + platformGstAmount;

  const dueProperties = properties.filter(
    (p) => p.billingStatus === "due" || p.billingStatus === "grace" || p.billingStatus === "past_due"
  );
  const hasDueProperties = dueProperties.length > 0;

  const filteredInvoices = invoices.filter((inv) => {
    const matchesSearch =
      inv.residentName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      inv.invoiceNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      inv.roomBed.toLowerCase().includes(searchQuery.toLowerCase()) ||
      inv.propertyName.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === "all" || inv.status === statusFilter;
    const matchesProp =
      selectedPropertyFilter === "all" || inv.propertyName.includes(selectedPropertyFilter);
    return matchesSearch && matchesStatus && matchesProp;
  });

  const handleRecordCash = () => {
    if (!cashModalInvoice) return;
    setIsCashSubmitting(true);
    setTimeout(() => {
      setInvoices((prev) =>
        prev.map((item) =>
          item.id === cashModalInvoice.id
            ? {
              ...item,
              status: "paid",
              paymentMethod: "CASH_OFFLINE",
              paymentRef: cashReceiptNote || `CASH-${Date.now().toString().slice(-4)}`,
              paidAt: new Date().toISOString().replace("T", " ").slice(0, 16),
            }
            : item
        )
      );
      setIsCashSubmitting(false);
      setCashModalInvoice(null);
      setCashReceiptNote("");
    }, 600);
  };

  const handleCopyLink = (inv: InvoiceItem) => {
    const paymentLink = `https://onestay360.in/pay/${inv.id.toLowerCase()}`;
    navigator.clipboard.writeText(paymentLink);
    setLinkCopiedId(inv.id);
    setTimeout(() => setLinkCopiedId(null), 2500);
  };

  const handleBulkDispatch = () => {
    setBulkDispatchDone(true);
    setTimeout(() => setBulkDispatchDone(false), 4000);
  };

  return (
    <div style={{ maxWidth: "1400px", margin: "0 auto", paddingBottom: "60px" }}>
      {/* Top Banner */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          marginBottom: "28px",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
            <span
              style={{
                fontSize: "12px",
                fontWeight: 700,
                color: "#059669",
                background: "#ECFDF5",
                padding: "2px 8px",
                borderRadius: "6px",
              }}
            >
              FINANCIAL OPERATIONS
            </span>
            <span style={{ fontSize: "12px", color: "#64748B" }}>Cycle: November 2026</span>
          </div>
          <h1 style={{ fontSize: "28px", fontWeight: 800, color: "#0F172A", letterSpacing: "-0.5px", margin: 0 }}>
            Billing & Financial Ledger
          </h1>
          <p style={{ fontSize: "14px", color: "#64748B", margin: "4px 0 0 0" }}>
            Tenant rent invoices, automated Cashfree payment processing, and OneStay360 SaaS platform subscriptions.
          </p>
        </div>

        <div style={{ display: "flex", gap: "10px" }}>
          {activeTab === "collections" ? (
            <button
              onClick={handleBulkDispatch}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "10px 18px",
                background: "#059669",
                color: "#FFFFFF",
                border: "none",
                borderRadius: "10px",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
                boxShadow: "0 2px 4px rgba(5,150,105,0.2)",
              }}
            >
              {bulkDispatchDone ? (
                <>
                  <CheckCircle2 size={16} /> Dispatched to WhatsApp & SMS!
                </>
              ) : (
                <>
                  <Send size={16} /> Bulk Send Payment Reminders
                </>
              )}
            </button>
          ) : hasDueProperties ? (
            <button
              onClick={() => {
                if (dueProperties.length > 0) {
                  setLicenseModalProperty(dueProperties[0]);
                }
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "10px 18px",
                background: "#059669",
                color: "#FFFFFF",
                border: "none",
                borderRadius: "10px",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
                boxShadow: "0 2px 4px rgba(5,150,105,0.2)",
              }}
            >
              <AlertCircle size={16} /> Pay Due Platform Licenses (Razorpay)
            </button>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span
                style={{
                  fontSize: "12px",
                  fontWeight: 700,
                  color: "#166534",
                  background: "#DCFCE7",
                  padding: "6px 12px",
                  borderRadius: "8px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                }}
              >
                <CheckCircle2 size={14} color="#16A34A" /> All Licenses Active & Paid
              </span>
              <button
                onClick={() => {
                  if (properties.length > 0) {
                    setLicenseModalProperty(properties[0]);
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "8px 14px",
                  background: "#FFFFFF",
                  color: "#475569",
                  border: "1px solid #CBD5E1",
                  borderRadius: "8px",
                  fontWeight: 600,
                  fontSize: "12px",
                  cursor: "pointer",
                }}
              >
                <Sparkles size={14} color="#059669" /> Advance Extension (+30d)
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Primary Tab Navigation */}
      <div
        style={{
          display: "flex",
          gap: "10px",
          marginBottom: "24px",
          borderBottom: "1px solid #E2E8F0",
          paddingBottom: "14px",
        }}
      >
        <button
          type="button"
          onClick={() => setActiveTab("collections")}
          style={{
            padding: "10px 18px",
            borderRadius: "10px",
            border: "none",
            fontWeight: 700,
            fontSize: "14px",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            background: activeTab === "collections" ? "#0F172A" : "#F1F5F9",
            color: activeTab === "collections" ? "#FFFFFF" : "#475569",
            transition: "all 0.15s ease",
          }}
        >
          <Receipt size={16} /> Resident Rent Collections & Invoices
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("platform_license")}
          style={{
            padding: "10px 18px",
            borderRadius: "10px",
            border: "none",
            fontWeight: 700,
            fontSize: "14px",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            background: activeTab === "platform_license" ? "#059669" : "#ECFDF5",
            color: activeTab === "platform_license" ? "#FFFFFF" : "#059669",
            transition: "all 0.15s ease",
          }}
        >
          <Sparkles size={16} /> OneStay360 SaaS License (₹30/bed/mo)
        </button>
      </div>

      {/* ======================================================== */}
      {/* TAB 1: RESIDENT RENT COLLECTIONS & INVOICE LEDGER */}
      {/* ======================================================== */}
      {activeTab === "collections" && (
        <>

          {/* Aggregate Financial Realization Cards */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: "16px",
              marginBottom: "28px",
            }}
          >
            <div
              style={{
                background: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "14px",
                padding: "20px",
                boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
              }}
            >
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#64748B", textTransform: "uppercase" }}>
                Total Invoiced (Nov)
              </div>
              <div style={{ fontSize: "26px", fontWeight: 900, color: "#0F172A", marginTop: "6px" }}>
                ₹{totalBilled.toLocaleString("en-IN")}
              </div>
              <div style={{ fontSize: "12px", color: "#64748B", marginTop: "4px" }}>
                {invoices.length} Resident invoices generated
              </div>
            </div>

            <div
              style={{
                background: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "14px",
                padding: "20px",
                boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
              }}
            >
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#059669", textTransform: "uppercase" }}>
                Total Realized (Paid)
              </div>
              <div style={{ fontSize: "26px", fontWeight: 900, color: "#059669", marginTop: "6px" }}>
                ₹{totalRealized.toLocaleString("en-IN")}
              </div>
              <div style={{ fontSize: "12px", color: "#059669", fontWeight: 600, marginTop: "4px" }}>
                {Math.round((totalRealized / totalBilled) * 100)}% realization rate
              </div>
            </div>

            <div
              style={{
                background: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "14px",
                padding: "20px",
                boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
              }}
            >
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#EA580C", textTransform: "uppercase" }}>
                Pending & Overdue Arrears
              </div>
              <div style={{ fontSize: "26px", fontWeight: 900, color: "#EA580C", marginTop: "6px" }}>
                ₹{totalPending.toLocaleString("en-IN")}
              </div>
              <div style={{ fontSize: "12px", color: "#64748B", marginTop: "4px" }}>
                {invoices.filter((i) => i.status !== "paid").length} invoices pending
              </div>
            </div>

            <div
              style={{
                background: "#FFFFFF",
                border: "1px solid #E2E8F0",
                borderRadius: "14px",
                padding: "20px",
                boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
              }}
            >
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#64748B", textTransform: "uppercase" }}>
                Collection Split
              </div>
              <div style={{ display: "flex", gap: "16px", marginTop: "10px" }}>
                <div>
                  <div style={{ fontSize: "11px", color: "#64748B", display: "flex", alignItems: "center", gap: "4px" }}>
                    <CreditCard size={12} color="#2563EB" /> Online UPI
                  </div>
                  <div style={{ fontSize: "16px", fontWeight: 800, color: "#0F172A", marginTop: "2px" }}>
                    ₹{onlineCollected.toLocaleString("en-IN")}
                  </div>
                </div>
                <div style={{ width: "1px", background: "#E2E8F0" }} />
                <div>
                  <div style={{ fontSize: "11px", color: "#64748B", display: "flex", alignItems: "center", gap: "4px" }}>
                    <Banknote size={12} color="#16A34A" /> Direct Cash
                  </div>
                  <div style={{ fontSize: "16px", fontWeight: 800, color: "#0F172A", marginTop: "2px" }}>
                    ₹{cashCollected.toLocaleString("en-IN")}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Filter & Search Bar */}
          <div
            style={{
              background: "#FFFFFF",
              border: "1px solid #E2E8F0",
              borderRadius: "14px",
              padding: "16px 20px",
              marginBottom: "20px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "12px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "12px", flex: 1, minWidth: "300px" }}>
              <div
                style={{
                  position: "relative",
                  flex: 1,
                  maxWidth: "360px",
                }}
              >
                <Search
                  size={16}
                  color="#94A3B8"
                  style={{ position: "absolute", left: "12px", top: "50%", transform: "translateY(-50%)" }}
                />
                <input
                  type="text"
                  placeholder="Search resident, invoice #, room..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "8px 12px 8px 36px",
                    border: "1px solid #CBD5E1",
                    borderRadius: "8px",
                    fontSize: "13px",
                    outline: "none",
                  }}
                />
              </div>

              {/* Property Selector */}
              <select
                value={selectedPropertyFilter}
                onChange={(e) => setSelectedPropertyFilter(e.target.value)}
                style={{
                  padding: "8px 12px",
                  border: "1px solid #CBD5E1",
                  borderRadius: "8px",
                  fontSize: "13px",
                  background: "#FFFFFF",
                  color: "#334155",
                  outline: "none",
                }}
              >
                <option value="all">All Properties</option>
                <option value="CyberPark">Zolo CyberPark Premier</option>
                <option value="TechZone">Zolo TechZone Luxury</option>
                <option value="Nexus">Zolo Nexus Hive</option>
                <option value="Silicon">Zolo Silicon Heights</option>
              </select>
            </div>

            {/* Status Pills */}
            <div style={{ display: "flex", gap: "6px" }}>
              {(["all", "paid", "pending", "overdue"] as const).map((st) => (
                <button
                  key={st}
                  onClick={() => setStatusFilter(st)}
                  style={{
                    padding: "6px 14px",
                    borderRadius: "8px",
                    fontSize: "12px",
                    fontWeight: 700,
                    textTransform: "capitalize",
                    border: statusFilter === st ? "1px solid #059669" : "1px solid #E2E8F0",
                    background: statusFilter === st ? "#ECFDF5" : "#FFFFFF",
                    color: statusFilter === st ? "#059669" : "#64748B",
                    cursor: "pointer",
                  }}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {/* Invoice Table */}
          <div
            style={{
              background: "#FFFFFF",
              border: "1px solid #E2E8F0",
              borderRadius: "14px",
              overflow: "hidden",
              boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
            }}
          >
            <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "13px" }}>
              <thead>
                <tr style={{ background: "#F8FAFC", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                  <th style={{ padding: "14px 18px", fontWeight: 700 }}>Invoice #</th>
                  <th style={{ padding: "14px 18px", fontWeight: 700 }}>Resident & Room</th>
                  <th style={{ padding: "14px 18px", fontWeight: 700 }}>Base Rent</th>
                  <th style={{ padding: "14px 18px", fontWeight: 700 }}>Electricity Submeter</th>
                  <th style={{ padding: "14px 18px", fontWeight: 700 }}>Total Due</th>
                  <th style={{ padding: "14px 18px", fontWeight: 700 }}>Status</th>
                  <th style={{ padding: "14px 18px", fontWeight: 700, textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvoices.map((inv) => (
                  <tr key={inv.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                    <td style={{ padding: "14px 18px" }}>
                      <div style={{ fontWeight: 700, color: "#0F172A" }}>{inv.invoiceNumber}</div>
                      <div style={{ fontSize: "11px", color: "#94A3B8" }}>Due: {inv.dueDate}</div>
                    </td>
                    <td style={{ padding: "14px 18px" }}>
                      <div style={{ fontWeight: 700, color: "#0F172A" }}>{inv.residentName}</div>
                      <div style={{ fontSize: "12px", color: "#64748B" }}>{inv.roomBed}</div>
                      <div style={{ fontSize: "11px", color: "#94A3B8" }}>{inv.propertyName}</div>
                    </td>
                    <td style={{ padding: "14px 18px", fontWeight: 600, color: "#334155" }}>
                      ₹{inv.baseRent.toLocaleString("en-IN")}
                    </td>
                    <td style={{ padding: "14px 18px" }}>
                      {inv.electricityTotal > 0 || inv.electricityUnits > 0 ? (
                        <>
                          <div style={{ display: "flex", alignItems: "center", gap: "5px", color: "#0F172A", fontWeight: 700 }}>
                            <Zap size={13} color="#F59E0B" />
                            <span>₹{inv.electricityTotal}</span>
                          </div>
                          <div style={{ fontSize: "11px", color: "#64748B" }}>
                            {inv.electricityUnits} units @ ₹{inv.electricityRate}/unit
                          </div>
                        </>
                      ) : (
                        <div>
                          <span style={{ fontSize: "11px", fontWeight: 700, color: "#059669", background: "#ECFDF5", padding: "2px 6px", borderRadius: "4px" }}>
                            Included in Rent
                          </span>
                          <div style={{ fontSize: "10px", color: "#64748B", marginTop: "2px" }}>Zero utility invoices</div>
                        </div>
                      )}
                    </td>
                    <td style={{ padding: "14px 18px" }}>
                      <div style={{ fontSize: "15px", fontWeight: 900, color: "#0F172A" }}>
                        ₹{inv.totalAmount.toLocaleString("en-IN")}
                      </div>
                    </td>
                    <td style={{ padding: "14px 18px" }}>
                      {inv.status === "paid" && (
                        <div>
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              fontSize: "11px",
                              fontWeight: 700,
                              color: "#16A34A",
                              background: "#DCFCE7",
                              padding: "3px 8px",
                              borderRadius: "6px",
                            }}
                          >
                            <CheckCircle2 size={12} /> PAID
                          </span>
                          <div style={{ fontSize: "10px", color: "#64748B", marginTop: "3px" }}>
                            {inv.paymentMethod === "CASHFREE_UPI" ? "Cashfree UPI" : "Cash Offline"}
                          </div>
                        </div>
                      )}
                      {inv.status === "pending" && (
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            fontSize: "11px",
                            fontWeight: 700,
                            color: "#D97706",
                            background: "#FEF3C7",
                            padding: "3px 8px",
                            borderRadius: "6px",
                          }}
                        >
                          <Clock size={12} /> PENDING
                        </span>
                      )}
                      {inv.status === "overdue" && (
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            fontSize: "11px",
                            fontWeight: 700,
                            color: "#DC2626",
                            background: "#FEE2E2",
                            padding: "3px 8px",
                            borderRadius: "6px",
                          }}
                        >
                          <AlertCircle size={12} /> OVERDUE
                        </span>
                      )}
                    </td>
                    <td style={{ padding: "14px 18px", textAlign: "right" }}>
                      <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                        {inv.status !== "paid" && (
                          <>
                            <button
                              onClick={() => handleCopyLink(inv)}
                              style={{
                                padding: "6px 10px",
                                borderRadius: "6px",
                                border: "1px solid #CBD5E1",
                                background: "#FFFFFF",
                                fontSize: "12px",
                                fontWeight: 600,
                                color: "#334155",
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                gap: "4px",
                              }}
                            >
                              {linkCopiedId === inv.id ? "Copied Link!" : "Copy Pay Link"}
                            </button>
                            <button
                              onClick={() => setCashModalInvoice(inv)}
                              style={{
                                padding: "6px 10px",
                                borderRadius: "6px",
                                border: "none",
                                background: "#059669",
                                fontSize: "12px",
                                fontWeight: 700,
                                color: "#FFFFFF",
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                gap: "4px",
                              }}
                            >
                              <Banknote size={13} /> Collect Cash
                            </button>
                          </>
                        )}
                        {inv.status === "paid" && (
                          <Link
                            href={`/business/billing/invoice/${inv.id}`}
                            style={{
                              padding: "6px 10px",
                              borderRadius: "6px",
                              border: "1px solid #E2E8F0",
                              background: "#F8FAFC",
                              fontSize: "12px",
                              fontWeight: 700,
                              color: "#334155",
                              textDecoration: "none",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                            }}
                          >
                            <Printer size={13} /> View / Print Tax Invoice
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* ======================================================== */}
      {/* TAB 2: ONESTAY360 FLAT SAAS PLATFORM LICENSE (₹30/BED) */}
      {/* ======================================================== */}
      {activeTab === "platform_license" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
          {/* SaaS Overview Cards */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: "16px",
            }}
          >
            <div style={{ background: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "14px", padding: "20px" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#64748B", textTransform: "uppercase" }}>
                Total Beds Managed
              </div>
              <div style={{ fontSize: "28px", fontWeight: 900, color: "#0F172A", marginTop: "6px" }}>
                {totalBedsCount} Beds
              </div>
              <div style={{ fontSize: "12px", color: "#64748B", marginTop: "4px" }}>
                Across {properties.length || 1} properties under management
              </div>
            </div>

            <div style={{ background: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "14px", padding: "20px" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#059669", textTransform: "uppercase" }}>
                OneStay360 SaaS Tariff
              </div>
              <div style={{ fontSize: "28px", fontWeight: 900, color: "#059669", marginTop: "6px" }}>
                ₹30 / bed / mo
              </div>
              <div style={{ fontSize: "12px", color: "#059669", fontWeight: 600, marginTop: "4px" }}>
                Predictable bed-based software license
              </div>
            </div>

            <div style={{ background: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "14px", padding: "20px" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#2563EB", textTransform: "uppercase" }}>
                Platform Rent Commission
              </div>
              <div style={{ fontSize: "28px", fontWeight: 900, color: "#2563EB", marginTop: "6px" }}>
                0% (₹0 Cut)
              </div>
              <div style={{ fontSize: "12px", color: "#2563EB", fontWeight: 600, marginTop: "4px" }}>
                100% of tenant rent goes directly to you
              </div>
            </div>

            <div style={{ background: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "14px", padding: "20px" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, color: "#0F172A", textTransform: "uppercase" }}>
                Monthly Platform Invoice
              </div>
              <div style={{ fontSize: "28px", fontWeight: 900, color: "#0F172A", marginTop: "6px" }}>
                ₹{totalPlatformPayable.toLocaleString("en-IN")}
              </div>
              <div style={{ fontSize: "12px", color: "#64748B", marginTop: "4px" }}>
                ₹{monthlyPlatformSaaS.toLocaleString()} base + ₹{platformGstAmount} (18% GST)
              </div>
            </div>
          </div>

          {/* Model Transparency Banner */}
          <div
            style={{
              background: "linear-gradient(135deg, #ECFDF5 0%, #F0FDF4 100%)",
              border: "1px solid #A7F3D0",
              borderRadius: "14px",
              padding: "20px 24px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "16px",
            }}
          >
            <div style={{ maxWidth: "800px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
                <span style={{ fontSize: "11px", fontWeight: 800, color: "#065F46", background: "#D1FAE5", padding: "2px 8px", borderRadius: "6px" }}>
                  TRANSPARENT BUSINESS MODEL
                </span>
                <strong style={{ fontSize: "15px", color: "#065F46" }}>
                  Zero Rent Deductions • Flat SaaS Software License
                </strong>
              </div>
              <p style={{ fontSize: "13px", color: "#047857", margin: 0, lineHeight: 1.5 }}>
                Unlike aggregator portals that take 5-10% of your tenant rent, OneStay360 operates purely on a flat <strong>₹30 per bed/month</strong> SaaS license.
                Whether you charge ₹7,000 or ₹20,000 rent per bed, <strong>100% of tenant payments go directly into your merchant bank account</strong> via Cashfree UPI with zero platform commission deductions.
              </p>
            </div>

            {hasDueProperties ? (
              <button
                onClick={() => {
                  if (dueProperties.length > 0) setLicenseModalProperty(dueProperties[0]);
                }}
                style={{
                  padding: "12px 22px",
                  background: "#059669",
                  color: "#FFFFFF",
                  border: "none",
                  borderRadius: "10px",
                  fontWeight: 800,
                  fontSize: "13px",
                  cursor: "pointer",
                  boxShadow: "0 4px 6px -1px rgba(5, 150, 105, 0.25)",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                }}
              >
                <AlertCircle size={16} /> Pay Due SaaS License
              </button>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "6px" }}>
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    padding: "8px 14px",
                    background: "#DCFCE7",
                    color: "#166534",
                    borderRadius: "8px",
                    fontWeight: 800,
                    fontSize: "13px",
                  }}
                >
                  <CheckCircle2 size={16} color="#16A34A" /> All Licenses Active & Paid
                </span>
                <button
                  onClick={() => {
                    if (properties.length > 0) setLicenseModalProperty(properties[0]);
                  }}
                  style={{
                    padding: "6px 12px",
                    background: "#FFFFFF",
                    color: "#059669",
                    border: "1px solid #A7F3D0",
                    borderRadius: "6px",
                    fontWeight: 700,
                    fontSize: "12px",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <Sparkles size={13} /> Optional Advance Extension
                </button>
              </div>
            )}
          </div>

          {/* Property-by-Property SaaS License Breakdown */}
          <div
            style={{
              background: "#FFFFFF",
              border: "1px solid #E2E8F0",
              borderRadius: "14px",
              overflow: "hidden",
              boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
            }}
          >
            <div style={{ padding: "18px 24px", borderBottom: "1px solid #E2E8F0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h3 style={{ fontSize: "16px", fontWeight: 800, color: "#0F172A", margin: 0 }}>
                  Property Platform License Roster
                </h3>
                <p style={{ fontSize: "12px", color: "#64748B", margin: "2px 0 0 0" }}>
                  Bed capacity and monthly ₹30/bed SaaS software license schedule.
                </p>
              </div>
              <span style={{ fontSize: "12px", color: "#64748B", fontWeight: 600 }}>
                {properties.length || 1} Registered Properties
              </span>
            </div>

            <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "13px" }}>
              <thead>
                <tr style={{ background: "#F8FAFC", borderBottom: "1px solid #E2E8F0", color: "#64748B" }}>
                  <th style={{ padding: "14px 20px", fontWeight: 700 }}>Property & City</th>
                  <th style={{ padding: "14px 20px", fontWeight: 700 }}>Total Beds</th>
                  <th style={{ padding: "14px 20px", fontWeight: 700 }}>Rate / Bed</th>
                  <th style={{ padding: "14px 20px", fontWeight: 700 }}>Monthly License Fee</th>
                  <th style={{ padding: "14px 20px", fontWeight: 700 }}>Status</th>
                  <th style={{ padding: "14px 20px", fontWeight: 700, textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {(properties.length > 0 ? properties : [
                  {
                    id: "prop_demo",
                    propertyId: "PNR-0001",
                    name: "Ram Nivas PG & Luxury Stays",
                    city: "Pune",
                    address: "Phase 1, Hinjawadi",
                    totalBeds: 6,
                    occupiedBeds: 2,
                    totalRooms: 2,
                    status: "active" as const,
                  } as PropertyData
                ]).map((prop) => {
                  const beds = prop.totalBeds || 6;
                  const fee = beds * 30;
                  const isPropDue = prop.billingStatus === "due" || prop.billingStatus === "grace" || prop.billingStatus === "past_due";

                  return (
                    <tr key={prop.id} style={{ borderBottom: "1px solid #F1F5F9" }}>
                      <td style={{ padding: "16px 20px" }}>
                        <div style={{ fontWeight: 800, color: "#0F172A" }}>{prop.name}</div>
                        <div style={{ fontSize: "12px", color: "#64748B" }}>{prop.city} • {prop.address}</div>
                      </td>
                      <td style={{ padding: "16px 20px" }}>
                        <span style={{ fontWeight: 800, color: "#0F172A", fontSize: "14px" }}>
                          {beds} Beds
                        </span>
                        <div style={{ fontSize: "11px", color: "#64748B" }}>
                          {prop.occupiedBeds || 0} Occupied
                        </div>
                      </td>
                      <td style={{ padding: "16px 20px", fontWeight: 700, color: "#334155" }}>
                        ₹30 / bed
                      </td>
                      <td style={{ padding: "16px 20px" }}>
                        <div style={{ fontSize: "15px", fontWeight: 900, color: "#0F172A" }}>
                          ₹{fee.toLocaleString("en-IN")} / mo
                        </div>
                        <div style={{ fontSize: "11px", color: "#64748B" }}>
                          + 18% GST (₹{Math.round(fee * 0.18)})
                        </div>
                      </td>
                      <td style={{ padding: "16px 20px" }}>
                        {isPropDue ? (
                          <>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                fontSize: "11px",
                                fontWeight: 700,
                                color: "#B45309",
                                background: "#FEF3C7",
                                padding: "3px 8px",
                                borderRadius: "6px",
                              }}
                            >
                              <AlertCircle size={12} /> PAYMENT DUE
                            </span>
                            <div style={{ fontSize: "10px", color: "#DC2626", marginTop: "3px", fontWeight: 600 }}>
                              Due: 5th Dec 2026
                            </div>
                          </>
                        ) : (
                          <>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                fontSize: "11px",
                                fontWeight: 700,
                                color: "#16A34A",
                                background: "#DCFCE7",
                                padding: "3px 8px",
                                borderRadius: "6px",
                              }}
                            >
                              <CheckCircle2 size={12} /> ACTIVE (PAID)
                            </span>
                            <div style={{ fontSize: "10px", color: "#64748B", marginTop: "3px" }}>
                              Next: 5th Dec 2026 • Not Due
                            </div>
                          </>
                        )}
                      </td>
                      <td style={{ padding: "16px 20px", textAlign: "right" }}>
                        {isPropDue ? (
                          <button
                            onClick={() => setLicenseModalProperty(prop)}
                            style={{
                              padding: "8px 14px",
                              borderRadius: "8px",
                              border: "none",
                              background: "#059669",
                              color: "#FFFFFF",
                              fontSize: "12px",
                              fontWeight: 700,
                              cursor: "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "5px",
                              boxShadow: "0 2px 4px rgba(5,150,105,0.2)",
                            }}
                          >
                            <CreditCard size={13} /> Pay Renewal
                          </button>
                        ) : (
                          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: "8px" }}>
                            <span
                              style={{
                                fontSize: "11px",
                                fontWeight: 700,
                                color: "#059669",
                                background: "#F0FDF4",
                                padding: "5px 10px",
                                borderRadius: "6px",
                                border: "1px solid #BBF7D0",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                              }}
                            >
                              <CheckCircle2 size={12} /> Paid
                            </span>
                            <button
                              onClick={() => setLicenseModalProperty(prop)}
                              title="Advance extension adds 30 days to your current subscription"
                              style={{
                                padding: "6px 10px",
                                borderRadius: "6px",
                                border: "1px solid #CBD5E1",
                                background: "#FFFFFF",
                                color: "#475569",
                                fontSize: "11px",
                                fontWeight: 600,
                                cursor: "pointer",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                              }}
                            >
                              <Sparkles size={11} color="#059669" /> Advance Extension
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Cashfree Platform License Renewal Modal */}
      {licenseModalProperty && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 23, 42, 0.6)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
            padding: "20px",
          }}
        >
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "16px",
              padding: "28px",
              maxWidth: "500px",
              width: "100%",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px" }}>
              <div
                style={{
                  width: "42px",
                  height: "42px",
                  borderRadius: "10px",
                  background: "#ECFDF5",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#059669",
                }}
              >
                <Sparkles size={22} />
              </div>
              <div>
                <h3 style={{ fontSize: "18px", fontWeight: 800, color: "#0F172A", margin: 0 }}>
                  Renew Platform License
                </h3>
                <div style={{ fontSize: "12px", color: "#64748B" }}>
                  {licenseModalProperty.name} • OneStay360 SaaS Subscription
                </div>
              </div>
            </div>

            {licenseRenewSuccess ? (
              <div style={{ padding: "24px 16px", textAlign: "center" }}>
                <div style={{ width: "50px", height: "50px", borderRadius: "50%", background: "#DCFCE7", color: "#16A34A", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 12px auto" }}>
                  <CheckCircle2 size={30} />
                </div>
                <h4 style={{ fontSize: "16px", fontWeight: 800, color: "#0F172A", margin: "0 0 6px 0" }}>
                  Platform License Renewed!
                </h4>
                <p style={{ fontSize: "13px", color: "#64748B", margin: "0 0 14px 0" }}>
                  SaaS subscription active for next 30 days. Payment verified live via Razorpay Gateway.
                </p>

                {renewalPaymentId && (
                  <div style={{ background: "#F1F5F9", borderRadius: "8px", padding: "10px 14px", fontSize: "12px", color: "#334155", textAlign: "left", marginBottom: "16px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "4px" }}>
                      <span style={{ color: "#64748B" }}>Razorpay Payment ID:</span>
                      <strong style={{ fontFamily: "monospace" }}>{renewalPaymentId}</strong>
                    </div>
                    {renewalOrderId && (
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <span style={{ color: "#64748B" }}>Razorpay Order ID:</span>
                        <strong style={{ fontFamily: "monospace" }}>{renewalOrderId}</strong>
                      </div>
                    )}
                  </div>
                )}

                <button
                  onClick={() => {
                    setLicenseRenewSuccess(false);
                    setLicenseModalProperty(null);
                    setRenewalPaymentId(null);
                    setRenewalOrderId(null);
                  }}
                  style={{
                    padding: "10px 24px",
                    background: "#059669",
                    color: "#FFFFFF",
                    border: "none",
                    borderRadius: "8px",
                    fontWeight: 700,
                    fontSize: "13px",
                    cursor: "pointer",
                  }}
                >
                  Done
                </button>
              </div>
            ) : (
              <>
                {!(licenseModalProperty.billingStatus === "due" || licenseModalProperty.billingStatus === "grace" || licenseModalProperty.billingStatus === "past_due") ? (
                  <div style={{ padding: "12px 14px", background: "#F0FDF4", border: "1px solid #BBF7D0", borderRadius: "10px", fontSize: "12px", color: "#166534", marginBottom: "16px", display: "flex", gap: "8px", alignItems: "flex-start" }}>
                    <CheckCircle2 size={16} style={{ color: "#16A34A", marginTop: "2px", flexShrink: 0 }} />
                    <div>
                      <strong style={{ display: "block", marginBottom: "2px" }}>License Currently Active &amp; Not Due:</strong>
                      This property is currently paid and active through <strong>5th Dec 2026</strong>. Paying now is an <strong>Advance Extension</strong> that will add +30 days to your validity (extending coverage through <strong>4th Jan 2027</strong>).
                    </div>
                  </div>
                ) : (
                  <div style={{ padding: "12px 14px", background: "#FEF3C7", border: "1px solid #FDE68A", borderRadius: "10px", fontSize: "12px", color: "#92400E", marginBottom: "16px", display: "flex", gap: "8px", alignItems: "flex-start" }}>
                    <AlertCircle size={16} style={{ color: "#D97706", marginTop: "2px", flexShrink: 0 }} />
                    <div>
                      <strong>Monthly License Due:</strong> Please complete your monthly SaaS renewal to maintain uninterrupted OneStay360 services.
                    </div>
                  </div>
                )}

                <div
                  style={{
                    background: "#F8FAFC",
                    border: "1px solid #E2E8F0",
                    borderRadius: "12px",
                    padding: "16px",
                    marginBottom: "16px",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "13px" }}>
                    <span style={{ color: "#64748B" }}>Bed Capacity:</span>
                    <strong style={{ color: "#0F172A" }}>{licenseModalProperty.totalBeds || 6} Beds</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "13px" }}>
                    <span style={{ color: "#64748B" }}>SaaS Tariff:</span>
                    <span style={{ fontWeight: 600, color: "#0F172A" }}>₹30 / bed / month</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "13px" }}>
                    <span style={{ color: "#64748B" }}>Platform Commission on Rent:</span>
                    <strong style={{ color: "#059669" }}>0% (₹0 cut)</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "13px" }}>
                    <span style={{ color: "#64748B" }}>License Subtotal:</span>
                    <span style={{ fontWeight: 600, color: "#0F172A" }}>
                      ₹{((licenseModalProperty.totalBeds || 6) * 30).toLocaleString("en-IN")}
                    </span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "13px" }}>
                    <span style={{ color: "#64748B" }}>GST (18%):</span>
                    <span style={{ fontWeight: 600, color: "#0F172A" }}>
                      ₹{Math.round(((licenseModalProperty.totalBeds || 6) * 30) * 0.18).toLocaleString("en-IN")}
                    </span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      paddingTop: "10px",
                      borderTop: "1px dashed #CBD5E1",
                      fontSize: "16px",
                    }}
                  >
                    <span style={{ fontWeight: 800, color: "#0F172A" }}>Total Payable:</span>
                    <span style={{ fontWeight: 900, color: "#059669" }}>
                      ₹{(
                        ((licenseModalProperty.totalBeds || 6) * 30) +
                        Math.round(((licenseModalProperty.totalBeds || 6) * 30) * 0.18)
                      ).toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>

                {paymentError && (
                  <div style={{ padding: "10px 14px", background: "#FEF2F2", border: "1px solid #FCA5A5", borderRadius: "8px", fontSize: "12px", color: "#DC2626", marginBottom: "16px", display: "flex", alignItems: "center", gap: "8px" }}>
                    <AlertCircle size={16} style={{ flexShrink: 0 }} />
                    <span>{paymentError}</span>
                  </div>
                )}

                <div style={{ padding: "12px", background: "#EFF6FF", border: "1px solid #BFDBFE", borderRadius: "8px", fontSize: "12px", color: "#1D4ED8", marginBottom: "20px" }}>
                  Live payment via <strong>Razorpay Payment Gateway</strong> (matching OneStay360 mobile app). Orders and signatures are cryptographically verified by server Cloud Functions.
                </div>

                <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px" }}>
                  <button
                    onClick={() => {
                      setLicenseModalProperty(null);
                      setPaymentError(null);
                    }}
                    style={{
                      padding: "10px 16px",
                      borderRadius: "8px",
                      border: "1px solid #CBD5E1",
                      background: "#FFFFFF",
                      fontSize: "13px",
                      fontWeight: 600,
                      color: "#64748B",
                      cursor: "pointer",
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleRazorpayLivePay}
                    disabled={isRenewingLicense}
                    style={{
                      padding: "10px 22px",
                      borderRadius: "8px",
                      border: "none",
                      background: "#059669",
                      fontSize: "13px",
                      fontWeight: 700,
                      color: "#FFFFFF",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      opacity: isRenewingLicense ? 0.7 : 1,
                    }}
                  >
                    <CreditCard size={15} />
                    {isRenewingLicense
                      ? "Opening Razorpay..."
                      : (licenseModalProperty.billingStatus === "due" || licenseModalProperty.billingStatus === "grace" || licenseModalProperty.billingStatus === "past_due")
                      ? "Pay Renewal with Razorpay (Live)"
                      : "Pay Advance Extension (Live)"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Collect Cash Offline Modal */}
      {cashModalInvoice && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15, 23, 42, 0.6)",
            backdropFilter: "blur(4px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
            padding: "20px",
          }}
        >
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "16px",
              padding: "28px",
              maxWidth: "480px",
              width: "100%",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px" }}>
              <div
                style={{
                  width: "40px",
                  height: "40px",
                  borderRadius: "10px",
                  background: "#DCFCE7",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#16A34A",
                }}
              >
                <Banknote size={22} />
              </div>
              <div>
                <h3 style={{ fontSize: "18px", fontWeight: 800, color: "#0F172A", margin: 0 }}>
                  Record Offline Cash Payment
                </h3>
                <div style={{ fontSize: "12px", color: "#64748B" }}>
                  Invoice: {cashModalInvoice.invoiceNumber} • {cashModalInvoice.residentName}
                </div>
              </div>
            </div>

            <div
              style={{
                background: "#F8FAFC",
                border: "1px solid #E2E8F0",
                borderRadius: "10px",
                padding: "16px",
                marginBottom: "20px",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "13px" }}>
                <span style={{ color: "#64748B" }}>Room / Bed:</span>
                <span style={{ fontWeight: 700, color: "#0F172A" }}>{cashModalInvoice.roomBed}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "13px" }}>
                <span style={{ color: "#64748B" }}>Base Rent:</span>
                <span style={{ fontWeight: 600, color: "#0F172A" }}>
                  ₹{cashModalInvoice.baseRent.toLocaleString("en-IN")}
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "13px" }}>
                <span style={{ color: "#64748B" }}>Submeter Electricity:</span>
                <span style={{ fontWeight: 600, color: "#0F172A" }}>₹{cashModalInvoice.electricityTotal}</span>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  paddingTop: "8px",
                  borderTop: "1px dashed #CBD5E1",
                  fontSize: "15px",
                }}
              >
                <span style={{ fontWeight: 800, color: "#0F172A" }}>Total Cash Collected:</span>
                <span style={{ fontWeight: 900, color: "#059669" }}>
                  ₹{cashModalInvoice.totalAmount.toLocaleString("en-IN")}
                </span>
              </div>
            </div>

            <div style={{ marginBottom: "20px" }}>
              <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#334155", marginBottom: "6px" }}>
                Physical Receipt # / Cash Memo Note (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. BOOK-3 / REC-4829 or Cash handed to warden"
                value={cashReceiptNote}
                onChange={(e) => setCashReceiptNote(e.target.value)}
                style={{
                  width: "100%",
                  padding: "10px 12px",
                  border: "1px solid #CBD5E1",
                  borderRadius: "8px",
                  fontSize: "13px",
                  outline: "none",
                }}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px" }}>
              <button
                onClick={() => setCashModalInvoice(null)}
                style={{
                  padding: "10px 16px",
                  borderRadius: "8px",
                  border: "1px solid #CBD5E1",
                  background: "#FFFFFF",
                  fontSize: "13px",
                  fontWeight: 600,
                  color: "#64748B",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                onClick={handleRecordCash}
                disabled={isCashSubmitting}
                style={{
                  padding: "10px 20px",
                  borderRadius: "8px",
                  border: "none",
                  background: "#059669",
                  fontSize: "13px",
                  fontWeight: 700,
                  color: "#FFFFFF",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                {isCashSubmitting ? "Recording..." : "Confirm Cash Receipt"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
