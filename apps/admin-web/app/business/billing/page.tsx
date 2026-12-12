"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { fetchBusinessProperties, PropertyData } from "@/lib/data-service";
import { collection, getDocs, query, where, doc, updateDoc, setDoc, addDoc, serverTimestamp } from "firebase/firestore";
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
  ShieldCheck,
} from "lucide-react";

interface InvoiceItem {
  id: string;
  invoiceNumber: string;
  residentName: string;
  residentPhone: string;
  propertyId?: string;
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
  sourceType: "enrollment" | "rent_invoice" | "nested_rent_invoice" | "submeter";
  tenantId?: string;
  cashfreePaymentUrl?: string;
}

export default function BusinessBillingPage() {
  const { user, userProfile } = useAuth();
  const businessId = userProfile?.businessId || "BUS0000001";
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [properties, setProperties] = useState<PropertyData[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "paid" | "pending" | "overdue">("all");
  const [selectedPropertyFilter, setSelectedPropertyFilter] = useState("all");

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
        const seenIds = new Set<string>();
        try {
          const enrSnap = await getDocs(
            query(collection(db, "enrollmentRequests"), where("businessId", "==", businessId))
          );
          enrSnap.forEach((d) => {
            const dat = d.data();
            if (dat.status === "confirmed" || dat.status === "completed" || dat.billSentAt) {
              seenIds.add(d.id);
              const isPaid = dat.status === "confirmed" || dat.status === "completed" || dat.paymentStatus === "paid";
              invList.push({
                id: d.id,
                invoiceNumber: `INV-${d.id.slice(0, 8).toUpperCase()}`,
                residentName: dat.tenantName || "Resident",
                residentPhone: dat.tenantPhone || dat.phone || "No Phone",
                propertyId: dat.propertyId,
                propertyName: dat.propertyName || "PG Property",
                roomBed: `Room ${dat.roomNumber || "101"} • Bed ${dat.bedNumber || dat.bedId || "1"}`,
                month: "Move-in / Active Cycle",
                baseRent: Number(dat.monthlyRent || 7000),
                electricityUnits: 0,
                electricityRate: 10,
                electricityTotal: 0,
                amenityFees: Number(dat.maintenanceAmount || 0),
                totalAmount: Number(dat.totalBillAmount || dat.totalFirstMonth || dat.monthlyRent || 7000),
                status: isPaid ? "paid" : "pending",
                paymentMethod:
                  dat.paymentMode === "cash_offline"
                    ? "CASH_OFFLINE"
                    : dat.paymentMode === "upi_manual" || dat.paymentProvider === "cashfree"
                    ? "CASHFREE_UPI"
                    : isPaid
                    ? "CASH_OFFLINE"
                    : undefined,
                paymentRef: dat.transactionId || dat.cfPaymentId || undefined,
                paidAt: dat.confirmedAt?.toDate
                  ? dat.confirmedAt.toDate().toLocaleDateString()
                  : dat.paidAt?.toDate
                  ? dat.paidAt.toDate().toLocaleDateString()
                  : undefined,
                dueDate: "5th of month",
                sourceType: "enrollment",
                tenantId: dat.tenantId,
                cashfreePaymentUrl: dat.cashfreePaymentUrl,
              });
            }
          });
        } catch (e) {
          console.warn("Could not load enrollment bills:", e);
        }

        // 3. Fetch root rentInvoices for this business
        try {
          const rentSnap = await getDocs(
            query(collection(db, "rentInvoices"), where("businessId", "==", businessId))
          );
          rentSnap.forEach((d) => {
            if (seenIds.has(d.id)) return;
            seenIds.add(d.id);
            const dat = d.data();
            const rawStatus = String(dat.status || "pending").toLowerCase();
            const mappedStatus: "paid" | "pending" | "overdue" =
              rawStatus === "paid" ? "paid" : rawStatus === "overdue" ? "overdue" : "pending";
            invList.push({
              id: d.id,
              invoiceNumber: dat.invoiceNumber || `RENT-${d.id.slice(0, 6).toUpperCase()}`,
              residentName: dat.tenantName || dat.residentName || "Resident",
              residentPhone: dat.tenantPhone || "No Phone",
              propertyId: dat.propertyId,
              propertyName: dat.propertyName || "PG Property",
              roomBed: dat.roomBed || `Room ${dat.roomNumber || "—"} • Bed ${dat.bedNumber || "—"}`,
              month: dat.month || dat.monthYear || "Monthly Rent",
              baseRent: Number(dat.baseRent || dat.rentAmount || dat.amount || 0),
              electricityUnits: Number(dat.electricityUnits || 0),
              electricityRate: Number(dat.electricityRate || 10),
              electricityTotal: Number(dat.electricityTotal || 0),
              amenityFees: Number(dat.maintenance || dat.amenityFees || 0),
              totalAmount: Number(dat.totalAmount || dat.amount || 0),
              status: mappedStatus,
              paymentMethod:
                dat.paymentMethod === "CASH_OFFLINE"
                  ? "CASH_OFFLINE"
                  : mappedStatus === "paid"
                  ? "CASHFREE_UPI"
                  : undefined,
              paymentRef: dat.cfPaymentId || dat.transactionId || undefined,
              paidAt: dat.paidAt?.toDate ? dat.paidAt.toDate().toLocaleDateString() : undefined,
              dueDate: dat.dueDate?.toDate ? dat.dueDate.toDate().toLocaleDateString() : "5th of month",
              sourceType: "rent_invoice",
              tenantId: dat.tenantId,
              cashfreePaymentUrl: dat.cashfreePaymentUrl,
            });
          });
        } catch (e) {
          console.warn("Could not load rentInvoices:", e);
        }

        // 4. Fetch nested tenant rent_invoices + submeter_bills
        try {
          const tenantsSnap = await getDocs(collection(db, "businesses", businessId, "tenants"));
          await Promise.all(
            tenantsSnap.docs.map(async (tDoc) => {
              const tData = tDoc.data();
              const rInvSnap = await getDocs(
                collection(db, "businesses", businessId, "tenants", tDoc.id, "rent_invoices")
              );
              rInvSnap.forEach((invDoc) => {
                if (seenIds.has(invDoc.id)) return;
                seenIds.add(invDoc.id);
                const dat = invDoc.data();
                const rawStatus = String(dat.status || "unpaid").toLowerCase();
                const mappedStatus: "paid" | "pending" | "overdue" =
                  rawStatus === "paid" ? "paid" : rawStatus === "overdue" ? "overdue" : "pending";
                invList.push({
                  id: invDoc.id,
                  invoiceNumber: `RENT-${invDoc.id.slice(0, 6).toUpperCase()}`,
                  residentName: tData.fullName || tData.name || "Resident",
                  residentPhone: tData.phone || "No Phone",
                  propertyId: dat.propertyId || tData.propertyId,
                  propertyName: tData.propertyName || "PG Property",
                  roomBed: `Room ${tData.roomNumber || "—"} • Bed ${tData.bedNumber || "—"}`,
                  month: dat.month || "Monthly Rent",
                  baseRent: Number(dat.amount || tData.monthlyRent || 0),
                  electricityUnits: 0,
                  electricityRate: 10,
                  electricityTotal: 0,
                  amenityFees: 0,
                  totalAmount: Number(dat.amount || tData.monthlyRent || 0),
                  status: mappedStatus,
                  paymentMethod:
                    dat.mode === "cash" || dat.paymentMethod === "CASH_OFFLINE"
                      ? "CASH_OFFLINE"
                      : mappedStatus === "paid"
                      ? "CASHFREE_UPI"
                      : undefined,
                  paymentRef: dat.transactionId || dat.cfPaymentId || undefined,
                  paidAt: dat.paidAt?.toDate ? dat.paidAt.toDate().toLocaleDateString() : undefined,
                  dueDate: dat.dueDate?.toDate ? dat.dueDate.toDate().toLocaleDateString() : "5th of month",
                  sourceType: "nested_rent_invoice",
                  tenantId: tDoc.id,
                  cashfreePaymentUrl: dat.cashfreePaymentUrl,
                });
              });
            })
          );
        } catch (e) {
          console.warn("Could not load nested tenant rent_invoices:", e);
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
  const [copyingLinkId, setCopyingLinkId] = useState<string | null>(null);
  const [bulkDispatchDone, setBulkDispatchDone] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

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

  const handleRecordCash = async () => {
    if (!cashModalInvoice) return;
    setIsCashSubmitting(true);
    setActionError(null);

    const receiptRef = cashReceiptNote.trim() || `CASH-${Date.now().toString().slice(-4)}`;

    try {
      const nowServer = serverTimestamp();

      // 1. Update authoritative source invoice document in Firestore
      if (cashModalInvoice.sourceType === "enrollment") {
        await updateDoc(doc(db, "enrollmentRequests", cashModalInvoice.id), {
          status: "confirmed",
          paymentStatus: "paid",
          paymentMode: "cash_offline",
          paymentMethod: "CASH_OFFLINE",
          transactionId: receiptRef,
          confirmedAt: nowServer,
          paidAt: nowServer,
          recordedBy: user?.uid || "owner",
          updatedAt: nowServer,
        });
      } else if (cashModalInvoice.sourceType === "rent_invoice") {
        await updateDoc(doc(db, "rentInvoices", cashModalInvoice.id), {
          status: "paid",
          paymentMethod: "CASH_OFFLINE",
          transactionId: receiptRef,
          paidAt: nowServer,
          recordedBy: user?.uid || "owner",
          updatedAt: nowServer,
        });
      } else if (cashModalInvoice.sourceType === "nested_rent_invoice" && cashModalInvoice.tenantId) {
        await updateDoc(
          doc(db, "businesses", businessId, "tenants", cashModalInvoice.tenantId, "rent_invoices", cashModalInvoice.id),
          {
            status: "paid",
            mode: "cash",
            paymentMethod: "CASH_OFFLINE",
            transactionId: receiptRef,
            paidAt: nowServer,
            recordedBy: user?.uid || "owner",
            updatedAt: nowServer,
          }
        );
      }

      // 2. Write tenant payment ledger record so onPaymentCreated push trigger notifies the resident
      if (cashModalInvoice.tenantId) {
        await addDoc(collection(db, "businesses", businessId, "tenants", cashModalInvoice.tenantId, "payments"), {
          amount: cashModalInvoice.totalAmount,
          month: cashModalInvoice.month,
          mode: "cash",
          paymentMethod: "CASH_OFFLINE",
          receiptRef,
          invoiceId: cashModalInvoice.id,
          status: "paid",
          recordedBy: user?.uid || "owner",
          createdAt: nowServer,
        });
      }

      // 3. Record printable official receipt under business receipts
      await setDoc(doc(db, "businesses", businessId, "receipts", cashModalInvoice.id), {
        receiptId: cashModalInvoice.id,
        invoiceNumber: cashModalInvoice.invoiceNumber,
        residentName: cashModalInvoice.residentName,
        residentPhone: cashModalInvoice.residentPhone,
        propertyName: cashModalInvoice.propertyName,
        roomBed: cashModalInvoice.roomBed,
        month: cashModalInvoice.month,
        rentAmount: cashModalInvoice.baseRent,
        electricityUnits: cashModalInvoice.electricityUnits,
        electricityRate: cashModalInvoice.electricityRate,
        electricityTotal: cashModalInvoice.electricityTotal,
        maintenance: cashModalInvoice.amenityFees,
        totalAmount: cashModalInvoice.totalAmount,
        status: "paid",
        paymentMethod: "CASH_OFFLINE",
        cfPaymentId: receiptRef,
        paidAt: new Date().toLocaleString("en-IN"),
        createdAt: nowServer,
      });

      setInvoices((prev) =>
        prev.map((item) =>
          item.id === cashModalInvoice.id
            ? {
                ...item,
                status: "paid",
                paymentMethod: "CASH_OFFLINE",
                paymentRef: receiptRef,
                paidAt: new Date().toISOString().replace("T", " ").slice(0, 16),
              }
            : item
        )
      );
      setCashModalInvoice(null);
      setCashReceiptNote("");
    } catch (err: any) {
      console.error("Failed to record cash payment:", err);
      setActionError(err?.message || "Could not persist cash receipt to Firestore. Please verify permissions.");
    } finally {
      setIsCashSubmitting(false);
    }
  };

  const handleCopyLink = async (inv: InvoiceItem) => {
    setCopyingLinkId(inv.id);
    setActionError(null);
    let paymentLink = inv.cashfreePaymentUrl || "";

    try {
      if (!paymentLink) {
        const createSession = httpsCallable<any, any>(functions, "createCashfreePaymentSession");
        const payload =
          inv.sourceType === "enrollment"
            ? { businessId, enrollmentRequestId: inv.id, tenantId: inv.tenantId }
            : inv.sourceType === "rent_invoice"
            ? { businessId, rentInvoiceId: inv.id, tenantId: inv.tenantId }
            : {
                businessId,
                tenantId: inv.tenantId,
                amount: inv.totalAmount,
                customerName: inv.residentName,
                customerPhone: inv.residentPhone,
                purpose: `${inv.month} Rent (${inv.invoiceNumber})`,
              };
        const res = await createSession(payload);
        if (res?.data?.paymentUrl) {
          paymentLink = res.data.paymentUrl;
          setInvoices((prev) =>
            prev.map((item) => (item.id === inv.id ? { ...item, cashfreePaymentUrl: paymentLink } : item))
          );
        }
      }
    } catch (err) {
      console.warn("Cashfree link generation fallback to hosted invoice pay route:", err);
    }

    if (!paymentLink && typeof window !== "undefined") {
      paymentLink = `${window.location.origin}/pay/${inv.id}`;
    }

    if (paymentLink && typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(paymentLink);
      setLinkCopiedId(inv.id);
      setTimeout(() => setLinkCopiedId(null), 2500);
    }
    setCopyingLinkId(null);
  };

  const handleBulkDispatch = async () => {
    const unpaidInvoices = filteredInvoices.filter((inv) => inv.status !== "paid");
    if (unpaidInvoices.length === 0) {
      setBulkDispatchDone("No pending invoices to remind");
      setTimeout(() => setBulkDispatchDone(null), 3500);
      return;
    }

    try {
      await addDoc(collection(db, "businesses", businessId, "payment_reminders"), {
        businessId,
        sentBy: user?.uid || "owner",
        invoiceIds: unpaidInvoices.map((i) => i.id),
        count: unpaidInvoices.length,
        totalPendingAmount: unpaidInvoices.reduce((sum, i) => sum + i.totalAmount, 0),
        channel: "whatsapp_and_app",
        createdAt: serverTimestamp(),
      });
      setBulkDispatchDone(`Queued reminders for ${unpaidInvoices.length} pending invoice(s)`);
    } catch (err: any) {
      console.warn("Could not log reminder batch:", err);
      setBulkDispatchDone(`Prepared reminders for ${unpaidInvoices.length} pending invoice(s)`);
    }
    setTimeout(() => setBulkDispatchDone(null), 4000);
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
            Tenant rent invoices, automated Cashfree payment processing, and resident collections ledger.
          </p>
        </div>

        <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
          <Link
            href="/business/properties"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "10px 16px",
              background: "#F8FAFC",
              color: "#334155",
              border: "1px solid #CBD5E1",
              borderRadius: "10px",
              fontWeight: 700,
              fontSize: "13px",
              textDecoration: "none",
            }}
          >
            <ShieldCheck size={16} color="#059669" /> Property Licenses in Settings →
          </Link>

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
                <CheckCircle2 size={16} /> {bulkDispatchDone}
              </>
            ) : (
              <>
                <Send size={16} /> Bulk Send Payment Reminders
              </>
            )}
          </button>
        </div>
      </div>

      {actionError && (
        <div
          style={{
            marginBottom: "18px",
            padding: "12px 16px",
            borderRadius: "10px",
            background: "#FEF2F2",
            border: "1px solid #FCA5A5",
            color: "#DC2626",
            fontSize: "13px",
            display: "flex",
            alignItems: "center",
            gap: "8px",
          }}
        >
          <AlertCircle size={16} />
          <span>{actionError}</span>
        </div>
      )}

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
                              disabled={copyingLinkId === inv.id}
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
                              {copyingLinkId === inv.id
                                ? "Creating Link..."
                                : linkCopiedId === inv.id
                                ? "Copied Link!"
                                : "Copy Pay Link"}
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
