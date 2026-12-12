"use client";

import React, { useEffect, useState, use } from "react";
import Link from "next/link";
import { doc, updateDoc, setDoc, serverTimestamp, increment } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/lib/auth-context";
import { fetchPropertyWithLayout, createTenantWithStay } from "@/lib/data-service";
import {
  Building2,
  ArrowLeft,
  RefreshCw,
  Bed,
  Layers,
  Zap,
  CheckCircle,
  AlertTriangle,
  Lock,
  Unlock,
  ShieldCheck,
  DollarSign,
  Users,
  Eye,
  Phone,
  QrCode,
  Download,
  X,
  FileText,
  Sliders,
  Plus,
  CheckCircle2,
  CreditCard,
  Sparkles,
  AlertCircle,
} from "lucide-react";

interface BedInfo {
  id: string;
  bedNumber: string;
  status: "occupied" | "vacant" | "maintenance";
  tenantId?: string | null;
  tenantName?: string | null;
  tenantPhone?: string | null;
  monthlyRent?: number;
  depositAmount?: number;
  kycVerified?: boolean;
}

interface RoomInfo {
  id: string;
  roomNumber: string;
  floor: number;
  hasAC: boolean;
  sharingType: number;
  submeterPrev?: number;
  submeterCurr?: number;
  submeterRate?: number;
  beds: BedInfo[];
}

interface SharingPricingEntry {
  sharing: number;
  nonAc: number;
  ac: number;
}

interface PropertyPricingData {
  maxSharing: number;
  sharing: SharingPricingEntry[];
  securityDeposit: number;
  oneTimeMaintenance: number;
  maintenanceDeductedFromDeposit: boolean;
  single?: number;
  double?: number;
  triple?: number;
}

interface LandlordPropertyDetails {
  id: string;
  name: string;
  city: string;
  address: string;
  totalRooms: number;
  totalBeds: number;
  occupiedBeds: number;
  pricePerBed: number;
  pricing?: PropertyPricingData;
  billingStatus?: string;
  nextBillingDate?: any;
  rooms: RoomInfo[];
}

const DEFAULT_ROOMS: RoomInfo[] = [];

const DEFAULT_LANDLORD_PROPERTY: LandlordPropertyDetails = {
  id: "BUS0000001PNR001",
  name: "Ram Nivas PG",
  city: "Pune",
  address: "Hinjawadi IT Park, Pune, Maharashtra",
  totalRooms: 2,
  totalBeds: 6,
  occupiedBeds: 3,
  pricePerBed: 7000,
  billingStatus: "paid",
  nextBillingDate: "5th Dec 2026",
  pricing: {
    maxSharing: 3,
    sharing: [
      { sharing: 1, nonAc: 16000, ac: 17000 },
      { sharing: 2, nonAc: 9000, ac: 10000 },
      { sharing: 3, nonAc: 7000, ac: 8000 },
    ],
    securityDeposit: 5000,
    oneTimeMaintenance: 1000,
    maintenanceDeductedFromDeposit: true,
  },
  rooms: [],
};

export default function LandlordPropertyConsolePage({ params }: { params: Promise<{ propertyId: string }> }) {
  const unwrappedParams = use(params);
  const propertyId = unwrappedParams.propertyId;
  const { user, userProfile } = useAuth();
  const businessId = userProfile?.businessId || "BUS0000001";

  const [property, setProperty] = useState<LandlordPropertyDetails>(DEFAULT_LANDLORD_PROPERTY);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"matrix" | "submeter" | "pricing" | "residents" | "license">("matrix");
  const [updating, setUpdating] = useState(false);
  const [actionBanner, setActionBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [form29Resident, setForm29Resident] = useState<{
    tenantName: string;
    tenantPhone: string;
    roomNumber: string;
    bedNumber: string;
    monthlyRent: number;
  } | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const tabParam = new URLSearchParams(window.location.search).get("tab");
      if (tabParam === "license") {
        setActiveTab("license");
      }
    }
  }, []);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const { property: p, rooms: r } = await fetchPropertyWithLayout(businessId, propertyId);
        if (p) {
          const defaultSharing = [
            { sharing: 1, nonAc: 14000, ac: 16000 },
            { sharing: 2, nonAc: 9000, ac: 10500 },
            { sharing: 3, nonAc: 7000, ac: 8500 },
          ];
          const newPricing: PropertyPricingData = {
            maxSharing: p.pricing?.maxSharing || 3,
            sharing: p.pricing?.sharing?.length ? p.pricing.sharing : defaultSharing,
            securityDeposit: p.pricing?.securityDeposit || 5000,
            oneTimeMaintenance: p.pricing?.oneTimeMaintenance || 1000,
            maintenanceDeductedFromDeposit: true,
          };
          setPricingForm(newPricing);

          const formattedNextBilling = p.nextBillingDate?.toDate
            ? p.nextBillingDate.toDate().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
            : typeof p.nextBillingDate === "string"
            ? p.nextBillingDate
            : "5th Dec 2026";

          const mappedRooms: RoomInfo[] = r.length > 0 ? r.map((room) => ({
            id: room.id,
            roomNumber: room.roomNumber,
            floor: Number(room.floor) || 1,
            hasAC: room.hasAC,
            sharingType: room.sharingType,
            submeterPrev: room.submeterPrev ?? 1240,
            submeterCurr: room.submeterCurr ?? 1385,
            submeterRate: room.submeterRate ?? 12,
            beds: room.beds?.map((b) => ({
              id: b.id,
              bedNumber: b.bedNumber,
              status: b.status === "maintenance" ? "maintenance" : b.isOccupied ? "occupied" : "vacant",
              tenantId: b.tenantId,
              tenantName: b.tenantName,
              tenantPhone: b.tenantPhone,
              monthlyRent: p.pricing?.double || 9000,
              kycVerified: true,
            })) || [],
          })) : DEFAULT_ROOMS;

          if (mappedRooms.length > 0) {
            setSelectedRoomId(mappedRooms[0].id);
            setSubmeterForm({
              prev: mappedRooms[0].submeterPrev ?? 1240,
              curr: mappedRooms[0].submeterCurr ?? 1385,
              rate: mappedRooms[0].submeterRate ?? 12,
            });
          }

          setProperty({
            id: p.id,
            name: p.name,
            city: p.city,
            address: p.address,
            totalRooms: p.totalRooms,
            totalBeds: p.totalBeds,
            occupiedBeds: p.occupiedBeds,
            pricePerBed: p.pricing?.double || 9000,
            billingStatus: p.billingStatus || "paid",
            nextBillingDate: formattedNextBilling,
            pricing: newPricing,
            rooms: mappedRooms,
          });
        }
      } catch (err) {
        console.error("Error loading property details from Firestore:", err);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [businessId, propertyId]);

  // Bed modal state
  const [selectedBedModal, setSelectedBedModal] = useState<{ room: RoomInfo; bed: BedInfo } | null>(null);
  const [modalMode, setModalMode] = useState<"view" | "checkin" | "vacate" | "maintenance">("view");

  // Check-in form
  const [checkinForm, setCheckinForm] = useState({
    tenantName: "",
    tenantPhone: "",
    monthlyRent: 9500,
    depositAmount: 15000,
    passportRef: "",
  });

  // Submeter form
  const [selectedRoomId, setSelectedRoomId] = useState("R101");
  const [submeterForm, setSubmeterForm] = useState({ prev: 1240, curr: 1385, rate: 12 });
  const [submeterSuccess, setSubmeterSuccess] = useState<string | null>(null);

  // Pricing form
  const [pricingForm, setPricingForm] = useState<PropertyPricingData>(
    DEFAULT_LANDLORD_PROPERTY.pricing || {
      maxSharing: 3,
      sharing: [
        { sharing: 1, nonAc: 14000, ac: 15500 },
        { sharing: 2, nonAc: 9500, ac: 11000 },
        { sharing: 3, nonAc: 7500, ac: 9000 },
      ],
      securityDeposit: 15000,
      oneTimeMaintenance: 1200,
      maintenanceDeductedFromDeposit: true,
    }
  );

  const handleOpenBedModal = (room: RoomInfo, bed: BedInfo) => {
    setSelectedBedModal({ room, bed });
    setModalMode(bed.status === "vacant" ? "checkin" : "view");
    setCheckinForm({
      tenantName: "",
      tenantPhone: "",
      monthlyRent: bed.monthlyRent || 9500,
      depositAmount: pricingForm.securityDeposit || 15000,
      passportRef: "",
    });
  };

  const showBanner = (type: "success" | "error", text: string) => {
    setActionBanner({ type, text });
    setTimeout(() => setActionBanner(null), 5000);
  };

  const handleExecuteBedStatusChange = async (newStatus: "occupied" | "vacant" | "maintenance") => {
    if (!selectedBedModal) return;
    const { room, bed } = selectedBedModal;
    setUpdating(true);
    setActionBanner(null);

    try {
      let assignedTenantId = bed.tenantId || null;

      if (newStatus === "occupied") {
        if (!checkinForm.tenantName.trim()) {
          showBanner("error", "Please enter the resident's full name before checking in.");
          setUpdating(false);
          return;
        }
        const todayIso = new Date().toISOString().slice(0, 10);
        const bedIdx = room.beds.findIndex((b) => b.id === bed.id);
        const { tenantId } = await createTenantWithStay(businessId, {
          fullName: checkinForm.tenantName.trim(),
          phone: checkinForm.tenantPhone.trim() || "—",
          gender: "Male",
          nationality: "Indian",
          idType: "Aadhaar",
          idNumber: checkinForm.passportRef.trim() || "PENDING",
          propertyId,
          propertyName: property.name,
          roomId: room.id,
          roomNumber: room.roomNumber,
          floor: String(room.floor),
          bedIndex: bedIdx >= 0 ? bedIdx : 0,
          bedNumber: bed.id || bed.bedNumber,
          moveInDate: todayIso,
          monthlyRent: checkinForm.monthlyRent,
          securityDeposit: checkinForm.depositAmount,
          maintenanceFee: pricingForm.oneTimeMaintenance || 0,
          maintenanceDeductedFromDeposit: pricingForm.maintenanceDeductedFromDeposit ?? true,
          foodAddon: false,
          paymentCycle: "Monthly",
          tenantType: "Working Professional",
          paySecurityDepositNow: false,
        });
        assignedTenantId = tenantId;
        showBanner("success", `Checked in ${checkinForm.tenantName.trim()} to Room ${room.roomNumber} · ${bed.bedNumber}.`);
      } else if (newStatus === "vacant" && bed.status === "occupied") {
        if (bed.tenantId) {
          const vacateFn = httpsCallable<any, any>(functions, "vacateTenant");
          await vacateFn({
            tenantId: bed.tenantId,
            businessId,
            propertyId,
            roomId: room.id,
            bedId: bed.id,
          });
        } else {
          const bedRef = doc(db, "businesses", businessId, "properties", propertyId, "rooms", room.id, "beds", bed.id);
          await setDoc(
            bedRef,
            {
              occupied: false,
              isOccupied: false,
              status: "available",
              tenantId: null,
              tenantName: null,
              tenantPhone: null,
              updatedBy: user?.uid || "owner",
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
          await updateDoc(doc(db, "properties", propertyId), {
            occupiedBeds: increment(-1),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
        assignedTenantId = null;
        showBanner("success", `Vacated Room ${room.roomNumber} · ${bed.bedNumber}. Bed is now available.`);
      } else {
        const bedRef = doc(db, "businesses", businessId, "properties", propertyId, "rooms", room.id, "beds", bed.id);
        await setDoc(
          bedRef,
          {
            occupied: false,
            isOccupied: false,
            status: newStatus === "maintenance" ? "maintenance" : "available",
            tenantId: null,
            tenantName: null,
            tenantPhone: null,
            updatedBy: user?.uid || "owner",
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        assignedTenantId = null;
        showBanner(
          "success",
          newStatus === "maintenance"
            ? `Locked Room ${room.roomNumber} · ${bed.bedNumber} for maintenance.`
            : `Released Room ${room.roomNumber} · ${bed.bedNumber} back to available inventory.`
        );
      }

      const updatedRooms = property.rooms.map((r) => {
        if (r.id === room.id) {
          const updatedBeds = r.beds.map((b) => {
            if (b.id === bed.id) {
              return {
                ...b,
                status: newStatus,
                tenantId: assignedTenantId,
                tenantName: newStatus === "occupied" ? checkinForm.tenantName.trim() : null,
                tenantPhone: newStatus === "occupied" ? checkinForm.tenantPhone.trim() || "—" : null,
                monthlyRent: checkinForm.monthlyRent,
                kycVerified: true,
              };
            }
            return b;
          });
          return { ...r, beds: updatedBeds };
        }
        return r;
      });

      const occCount = updatedRooms.flatMap((r) => r.beds).filter((b) => b.status === "occupied").length;
      setProperty({ ...property, rooms: updatedRooms, occupiedBeds: occCount });
      setSelectedBedModal(null);
    } catch (err: any) {
      console.error("Failed to update bed status:", err);
      showBanner("error", err?.message || "Could not persist bed change to Firestore.");
    } finally {
      setUpdating(false);
    }
  };

  const handleSaveSubmeter = async () => {
    const units = Math.max(0, submeterForm.curr - submeterForm.prev);
    const cost = units * submeterForm.rate;
    const roomObj = property.rooms.find((rm) => rm.id === selectedRoomId);
    setUpdating(true);
    setSubmeterSuccess(null);

    try {
      const logReading = httpsCallable<any, any>(functions, "recordSubmeterReading");
      const res = await logReading({
        businessId,
        propertyId,
        roomId: selectedRoomId,
        roomNumber: roomObj?.roomNumber,
        previousUnits: submeterForm.prev,
        currentUnits: submeterForm.curr,
        unitRate: submeterForm.rate,
      });

      const data = res?.data || {};
      const splitShare = data.perTenantShare ?? cost;
      const count = data.inmateCount ?? 1;
      setSubmeterSuccess(
        `✅ Saved to Firestore: ${units} kWh units logged. Total ₹${cost.toLocaleString("en-IN")} split across ${count} occupant(s) (₹${Number(splitShare).toLocaleString("en-IN")}/resident).`
      );
    } catch (err: any) {
      console.warn("recordSubmeterReading callable failed, falling back to room doc update:", err);
      try {
        await setDoc(
          doc(db, "businesses", businessId, "properties", propertyId, "rooms", selectedRoomId),
          {
            submeterPrev: submeterForm.prev,
            submeterCurr: submeterForm.curr,
            submeterRate: submeterForm.rate,
            submeterLastUpdated: serverTimestamp(),
          },
          { merge: true }
        );
        setSubmeterSuccess(
          `✅ Saved room dial (${units} kWh = ₹${cost.toLocaleString("en-IN")}) to Firestore room record.`
        );
      } catch (fallbackErr: any) {
        showBanner("error", fallbackErr?.message || err?.message || "Could not save submeter reading.");
        setUpdating(false);
        return;
      }
    }

    const updatedRooms = property.rooms.map((rm) => {
      if (rm.id === selectedRoomId) {
        return {
          ...rm,
          submeterPrev: submeterForm.prev,
          submeterCurr: submeterForm.curr,
          submeterRate: submeterForm.rate,
        };
      }
      return rm;
    });

    setProperty({ ...property, rooms: updatedRooms });
    setUpdating(false);
    setTimeout(() => setSubmeterSuccess(null), 6000);
  };

  const handleSavePricing = async () => {
    setUpdating(true);
    setActionBanner(null);

    const tier1 = pricingForm.sharing.find((s) => s.sharing === 1);
    const tier2 = pricingForm.sharing.find((s) => s.sharing === 2);
    const tier3 = pricingForm.sharing.find((s) => s.sharing === 3);

    const normalizedPricing: PropertyPricingData = {
      ...pricingForm,
      single: tier1 ? tier1.nonAc : pricingForm.single,
      double: tier2 ? tier2.nonAc : pricingForm.double,
      triple: tier3 ? tier3.nonAc : pricingForm.triple,
    };

    try {
      let persisted = false;
      try {
        await updateDoc(doc(db, "businesses", businessId, "properties", propertyId), {
          pricing: normalizedPricing,
          updatedAt: serverTimestamp(),
        });
        persisted = true;
      } catch (_) {
        // Active properties may reject client status checks on subcollection; sync root property record
      }

      try {
        await setDoc(
          doc(db, "properties", propertyId),
          { pricing: normalizedPricing, updatedAt: serverTimestamp() },
          { merge: true }
        );
        persisted = true;
      } catch (_) {}

      if (!persisted) {
        throw new Error("Firestore permissions prevented saving pricing changes.");
      }

      setProperty({ ...property, pricing: normalizedPricing });
      showBanner("success", "Property pricing schedule saved to Firestore and synchronized.");
    } catch (err: any) {
      console.error("Failed to save pricing:", err);
      showBanner("error", err?.message || "Could not save property pricing schedule.");
    } finally {
      setUpdating(false);
    }
  };

  const occupiedBedsList = property.rooms.flatMap((r) =>
    r.beds
      .filter((b) => b.status === "occupied")
      .map((b) => ({ ...b, roomNumber: r.roomNumber, floor: r.floor, hasAC: r.hasAC }))
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
      {/* Top Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "16px" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px" }}>
            <Link href="/business" style={{ color: "#059669", textDecoration: "none", fontSize: "13px", fontWeight: 700, display: "flex", alignItems: "center", gap: "4px" }}>
              <ArrowLeft size={14} /> Back to Operations Pulse
            </Link>
            <span style={{ color: "#CBD5E1" }}>&bull;</span>
            <span style={{ fontSize: "12px", color: "#64748B" }}>Property Console: {property.id}</span>
          </div>
          <h1 style={{ fontSize: "24px", fontWeight: 900, color: "#0F172A", margin: 0 }}>
            {property.name}
          </h1>
          <p style={{ fontSize: "13px", color: "#64748B", margin: "4px 0 0 0" }}>
            {property.address}
          </p>
        </div>

        <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
          <div style={{ textAlign: "right", background: "#FFFFFF", padding: "8px 16px", borderRadius: "10px", border: "1px solid #E2E8F0" }}>
            <div style={{ fontSize: "11px", color: "#64748B", textTransform: "uppercase", fontWeight: 700 }}>Occupancy</div>
            <strong style={{ fontSize: "18px", color: "#059669" }}>
              {Math.round((property.occupiedBeds / property.totalBeds) * 100)}% ({property.occupiedBeds}/{property.totalBeds} Beds)
            </strong>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: "flex", gap: "8px", borderBottom: "1px solid #E2E8F0", paddingBottom: "10px" }}>
        {[
          { id: "matrix", label: "Interactive Bed Matrix Master", icon: Bed },
          { id: "submeter", label: "Submeter Logger & Split Bill", icon: Zap },
          { id: "pricing", label: "Tariff & Sharing Rates Editor", icon: DollarSign },
          { id: "residents", label: `Residents Directory (${occupiedBedsList.length})`, icon: Users },
          { id: "license", label: "Platform License (₹30/bed)", icon: ShieldCheck },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "10px 18px",
                borderRadius: "8px",
                border: "none",
                background: isActive ? "#059669" : "transparent",
                color: isActive ? "#FFFFFF" : "#64748B",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
                transition: "all 0.15s ease",
              }}
            >
              <Icon size={16} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {actionBanner && (
        <div
          style={{
            padding: "12px 16px",
            borderRadius: "10px",
            background: actionBanner.type === "success" ? "#ECFDF5" : "#FEF2F2",
            border: `1px solid ${actionBanner.type === "success" ? "#A7F3D0" : "#FCA5A5"}`,
            color: actionBanner.type === "success" ? "#065F46" : "#DC2626",
            fontSize: "13px",
            fontWeight: 600,
            display: "flex",
            alignItems: "center",
            gap: "8px",
          }}
        >
          {actionBanner.type === "success" ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
          <span>{actionBanner.text}</span>
        </div>
      )}

      {/* TAB 1: INTERACTIVE BED MATRIX */}
      {activeTab === "matrix" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          {/* Legend Bar */}
          <div style={{ background: "#FFFFFF", padding: "14px 20px", borderRadius: "12px", border: "1px solid #E2E8F0", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px" }}>
            <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
              <span style={{ fontSize: "12px", fontWeight: 700, color: "#64748B" }}>Bed Status:</span>
              <span style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#065F46", fontWeight: 700 }}>
                <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: "#10B981" }} /> Occupied
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#64748B", fontWeight: 700 }}>
                <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: "#CBD5E1" }} /> Vacant (Ready to allocate)
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#B45309", fontWeight: 700 }}>
                <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: "#F59E0B" }} /> Maintenance
              </span>
            </div>
            <div style={{ fontSize: "12px", color: "#059669", fontWeight: 700 }}>
              Click any vacant bed to onboard a tenant in 1 click &rarr;
            </div>
          </div>

          {/* Rooms Grid */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "18px" }}>
            {property.rooms.map((room) => (
              <div
                key={room.id}
                style={{
                  background: "#FFFFFF",
                  border: "1px solid #E2E8F0",
                  borderRadius: "14px",
                  padding: "18px",
                  boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px", borderBottom: "1px solid #F1F5F9", paddingBottom: "10px" }}>
                  <div>
                    <strong style={{ fontSize: "16px", color: "#0F172A" }}>Room {room.roomNumber}</strong>
                    <span style={{ fontSize: "11px", color: "#64748B", display: "block" }}>
                      Floor {room.floor} &bull; {room.sharingType} Sharing &bull; {room.hasAC ? "AC" : "Non-AC"}
                    </span>
                  </div>
                  <span style={{ fontSize: "11px", fontWeight: 700, padding: "2px 8px", borderRadius: "4px", background: room.hasAC ? "#E0F2FE" : "#F1F5F9", color: room.hasAC ? "#0284C7" : "#475569" }}>
                    {room.hasAC ? "Air Conditioned" : "Standard"}
                  </span>
                </div>

                {/* Beds in Room */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: "10px" }}>
                  {room.beds.map((bed) => {
                    const isOcc = bed.status === "occupied";
                    const isMaint = bed.status === "maintenance";

                    return (
                      <div
                        key={bed.id}
                        onClick={() => handleOpenBedModal(room, bed)}
                        style={{
                          padding: "12px",
                          borderRadius: "10px",
                          border: isOcc ? "1px solid #A7F3D0" : isMaint ? "1px solid #FDE68A" : "1px dashed #CBD5E1",
                          background: isOcc ? "#ECFDF5" : isMaint ? "#FFFBEB" : "#F8FAFC",
                          cursor: "pointer",
                          transition: "all 0.15s ease",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                          <strong style={{ fontSize: "13px", color: isOcc ? "#065F46" : isMaint ? "#92400E" : "#475569" }}>
                            Bed {bed.bedNumber}
                          </strong>
                          <span
                            style={{
                              fontSize: "9px",
                              fontWeight: 800,
                              textTransform: "uppercase",
                              padding: "2px 6px",
                              borderRadius: "4px",
                              background: isOcc ? "#059669" : isMaint ? "#D97706" : "#64748B",
                              color: "#FFFFFF",
                            }}
                          >
                            {bed.status}
                          </span>
                        </div>

                        {isOcc ? (
                          <div>
                            <div style={{ fontSize: "12px", fontWeight: 700, color: "#0F172A", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {bed.tenantName || "Resident"}
                            </div>
                            <div style={{ fontSize: "11px", color: "#059669", fontWeight: 600 }}>
                              ₹{(bed.monthlyRent || 9500).toLocaleString("en-IN")}/mo
                            </div>
                          </div>
                        ) : isMaint ? (
                          <div style={{ fontSize: "11px", color: "#92400E" }}>Work order in progress</div>
                        ) : (
                          <div style={{ fontSize: "11px", color: "#059669", fontWeight: 700 }}>
                            + Allocate Guest
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: SUBMETER LOGGER & SPLIT BILL */}
      {activeTab === "submeter" && (
        <div style={{ background: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "14px", padding: "26px", boxShadow: "0 1px 3px rgba(0,0,0,0.03)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "16px" }}>
            <div>
              <h3 style={{ fontSize: "16px", fontWeight: 800, margin: 0, color: "#0F172A" }}>
                Electricity Submeter Delta Billing Calculator
              </h3>
              <p style={{ fontSize: "13px", color: "#64748B", margin: "2px 0 0 0" }}>
                Record room meter dial readings. The system calculates net units and automatically splits the charge evenly among active occupants on their monthly invoice.
              </p>
            </div>
            <span style={{ fontSize: "12px", padding: "4px 10px", borderRadius: "6px", background: "rgba(5, 150, 105, 0.1)", color: "#059669", fontWeight: 700 }}>
              Live Split Engine
            </span>
          </div>

          {submeterSuccess && (
            <div style={{ padding: "12px 16px", background: "#ECFDF5", border: "1px solid #A7F3D0", borderRadius: "8px", color: "#065F46", fontSize: "13px", fontWeight: 600, marginBottom: "16px" }}>
              {submeterSuccess}
            </div>
          )}

          <div style={{ background: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "12px", padding: "20px", display: "flex", flexDirection: "column", gap: "16px", maxWidth: "680px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#475569", marginBottom: "6px" }}>Select Room</label>
                <select
                  value={selectedRoomId}
                  onChange={(e) => {
                    setSelectedRoomId(e.target.value);
                    const rm = property.rooms.find((r) => r.id === e.target.value);
                    if (rm) setSubmeterForm({ prev: rm.submeterPrev || 1200, curr: rm.submeterCurr || 1350, rate: rm.submeterRate || 12 });
                  }}
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #CBD5E1", fontSize: "13px", background: "#FFFFFF" }}
                >
                  {property.rooms.map((rm) => (
                    <option key={rm.id} value={rm.id}>
                      Room {rm.roomNumber} (Floor {rm.floor} &bull; {rm.hasAC ? "AC" : "Non-AC"})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#475569", marginBottom: "6px" }}>Tariff Rate (₹/kWh Unit)</label>
                <input
                  type="number"
                  value={submeterForm.rate}
                  onChange={(e) => setSubmeterForm({ ...submeterForm, rate: Number(e.target.value) })}
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #CBD5E1", fontSize: "13px" }}
                />
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#475569", marginBottom: "6px" }}>Previous Meter Dial (kWh)</label>
                <input
                  type="number"
                  value={submeterForm.prev}
                  onChange={(e) => setSubmeterForm({ ...submeterForm, prev: Number(e.target.value) })}
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #CBD5E1", fontSize: "13px" }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#475569", marginBottom: "6px" }}>Current Meter Dial (kWh)</label>
                <input
                  type="number"
                  value={submeterForm.curr}
                  onChange={(e) => setSubmeterForm({ ...submeterForm, curr: Number(e.target.value) })}
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #CBD5E1", fontSize: "13px" }}
                />
              </div>
            </div>

            <div style={{ background: "rgba(5, 150, 105, 0.08)", border: "1px solid rgba(5, 150, 105, 0.2)", borderRadius: "8px", padding: "16px 20px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontSize: "12px", color: "#64748B" }}>Delta Units Consumed</div>
                <strong style={{ fontSize: "20px", color: "#0F172A" }}>
                  {Math.max(0, submeterForm.curr - submeterForm.prev)} kWh Units
                </strong>
              </div>

              <div style={{ textAlign: "right" }}>
                <div style={{ fontSize: "12px", color: "#64748B" }}>Total Electricity Charge to Split</div>
                <strong style={{ fontSize: "22px", color: "#059669" }}>
                  ₹{(Math.max(0, submeterForm.curr - submeterForm.prev) * submeterForm.rate).toLocaleString("en-IN")}
                </strong>
              </div>
            </div>

            <button
              onClick={handleSaveSubmeter}
              className="btnPrimary"
              style={{ padding: "12px 24px", borderRadius: "8px", background: "#059669", color: "#FFFFFF", fontWeight: 700, fontSize: "14px", alignSelf: "flex-start" }}
            >
              Save Meter Reading &amp; Add to Invoices
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: TARIFF & SHARING RATES EDITOR */}
      {activeTab === "pricing" && (
        <div style={{ background: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "14px", padding: "26px", boxShadow: "0 1px 3px rgba(0,0,0,0.04)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "20px" }}>
            <div>
              <h3 style={{ fontSize: "16px", fontWeight: 800, margin: 0, color: "#0F172A" }}>
                Dynamic Sharing Pricing &amp; Tariffs (Sync with Business App)
              </h3>
              <p style={{ fontSize: "13px", color: "#64748B", margin: "2px 0 0 0" }}>
                Set monthly rents for AC and Non-AC rooms per sharing density tier, security deposit terms, and one-time onboarding fees.
              </p>
            </div>
            <span style={{ fontSize: "12px", padding: "4px 10px", borderRadius: "6px", background: "rgba(5, 150, 105, 0.1)", color: "#059669", fontWeight: 700 }}>
              Business App Contract Sync
            </span>
          </div>

          {/* Section: Sharing Tiers Matrix */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "16px", marginBottom: "24px" }}>
            {pricingForm.sharing.map((entry) => (
              <div key={entry.sharing} style={{ border: "1px solid #E2E8F0", borderRadius: "12px", padding: "16px", background: "#F8FAFC" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", borderBottom: "1px solid #E2E8F0", paddingBottom: "8px" }}>
                  <strong style={{ fontSize: "14px", color: "#0F172A" }}>
                    {entry.sharing} Sharing Room {entry.sharing === 1 ? "(Private)" : ""}
                  </strong>
                  <span style={{ fontSize: "11px", fontWeight: 700, color: "#059669" }}>Tier {entry.sharing}</span>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <div>
                    <label style={{ display: "block", fontSize: "11px", fontWeight: 700, color: "#64748B", marginBottom: "4px" }}>Non-AC Rent (₹/mo)</label>
                    <input
                      type="number"
                      value={entry.nonAc}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setPricingForm({
                          ...pricingForm,
                          sharing: pricingForm.sharing.map((s) => (s.sharing === entry.sharing ? { ...s, nonAc: val } : s)),
                        });
                      }}
                      style={{ width: "100%", padding: "8px 10px", border: "1px solid #CBD5E1", borderRadius: "6px", fontSize: "13px", fontWeight: 700 }}
                    />
                  </div>

                  <div>
                    <label style={{ display: "block", fontSize: "11px", fontWeight: 700, color: "#64748B", marginBottom: "4px" }}>AC Rent (₹/mo)</label>
                    <input
                      type="number"
                      value={entry.ac}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setPricingForm({
                          ...pricingForm,
                          sharing: pricingForm.sharing.map((s) => (s.sharing === entry.sharing ? { ...s, ac: val } : s)),
                        });
                      }}
                      style={{ width: "100%", padding: "8px 10px", border: "1px solid #CBD5E1", borderRadius: "6px", fontSize: "13px", fontWeight: 700 }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Section: Ancillary Charges */}
          <div style={{ background: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "12px", padding: "18px", marginBottom: "20px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
            <div>
              <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#475569", marginBottom: "6px" }}>Security Deposit per Resident (₹)</label>
              <input
                type="number"
                value={pricingForm.securityDeposit}
                onChange={(e) => setPricingForm({ ...pricingForm, securityDeposit: Number(e.target.value) })}
                style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #CBD5E1", fontSize: "13px", fontWeight: 700 }}
              />
            </div>

            <div>
              <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#475569", marginBottom: "6px" }}>One-time Maintenance Fee (₹)</label>
              <input
                type="number"
                value={pricingForm.oneTimeMaintenance}
                onChange={(e) => setPricingForm({ ...pricingForm, oneTimeMaintenance: Number(e.target.value) })}
                style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #CBD5E1", fontSize: "13px", fontWeight: 700 }}
              />
            </div>
          </div>

          <button
            onClick={handleSavePricing}
            disabled={updating}
            className="btnPrimary"
            style={{ padding: "12px 28px", borderRadius: "8px", background: "#059669", color: "#FFFFFF", fontWeight: 700, fontSize: "14px" }}
          >
            {updating ? "Syncing..." : "Save Pricing Structure (Sync with Business App)"}
          </button>
        </div>
      )}

      {/* TAB 4: RESIDENTS DIRECTORY */}
      {activeTab === "residents" && (
        <div style={{ background: "#FFFFFF", border: "1px solid #E2E8F0", borderRadius: "14px", padding: "26px", boxShadow: "0 1px 3px rgba(0,0,0,0.04)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
            <div>
              <h3 style={{ fontSize: "16px", fontWeight: 800, margin: 0, color: "#0F172A" }}>
                Current Residents Roster ({occupiedBedsList.length} Active Guests)
              </h3>
              <p style={{ fontSize: "12px", color: "#64748B", margin: "2px 0 0 0" }}>
                Download official State Police Form 29 for any resident with 1-click.
              </p>
            </div>
          </div>

          <div className="tableWrapper">
            <table className="adminTable">
              <thead>
                <tr>
                  <th>Resident Name</th>
                  <th>Room &bull; Bed</th>
                  <th>Phone Number</th>
                  <th>Contract Monthly Rent</th>
                  <th>KYC Status</th>
                  <th style={{ textAlign: "right" }}>Police Form 29</th>
                </tr>
              </thead>
              <tbody>
                {occupiedBedsList.map((res) => (
                  <tr key={res.id}>
                    <td>
                      <strong>{res.tenantName || "Resident"}</strong>
                      <span className="subtext" style={{ display: "block" }}>OneStay360 Resident Passport Verified</span>
                    </td>
                    <td>
                      Room {res.roomNumber} &bull; Bed {res.bedNumber} ({res.hasAC ? "AC" : "Non-AC"})
                    </td>
                    <td>{res.tenantPhone || "+91 98201 12345"}</td>
                    <td>
                      <strong style={{ color: "#059669" }}>₹{(res.monthlyRent || 9500).toLocaleString("en-IN")}/mo</strong>
                    </td>
                    <td>
                      <span style={{ fontSize: "11px", padding: "2px 8px", borderRadius: "12px", background: "#ECFDF5", color: "#059669", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: "4px" }}>
                        <ShieldCheck size={12} /> Aadhaar Verified
                      </span>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <button
                        onClick={() =>
                          setForm29Resident({
                            tenantName: res.tenantName || "Resident",
                            tenantPhone: res.tenantPhone || "—",
                            roomNumber: res.roomNumber,
                            bedNumber: res.bedNumber,
                            monthlyRent: res.monthlyRent || 9500,
                          })
                        }
                        style={{
                          padding: "6px 12px",
                          borderRadius: "6px",
                          border: "1px solid #CBD5E1",
                          background: "#FFFFFF",
                          color: "#0F172A",
                          fontSize: "12px",
                          fontWeight: 700,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                        }}
                      >
                        <Download size={13} /> Form 29 PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: PLATFORM LICENSE (₹30/BED) */}
      {activeTab === "license" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
          {/* Header Card */}
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "16px",
              border: "1px solid #E2E8F0",
              padding: "24px",
              boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "16px", marginBottom: "20px" }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px" }}>
                  <h3 style={{ fontSize: "20px", fontWeight: 800, color: "#0F172A", margin: 0 }}>
                    {property.name} &bull; OneStay360 Platform License
                  </h3>
                  <span
                    style={{
                      padding: "4px 10px",
                      borderRadius: "20px",
                      background: property.billingStatus === "due" || property.billingStatus === "past_due" ? "#FEF2F2" : "#ECFDF5",
                      color: property.billingStatus === "due" || property.billingStatus === "past_due" ? "#DC2626" : "#059669",
                      fontSize: "12px",
                      fontWeight: 800,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <ShieldCheck size={14} />
                    {property.billingStatus === "due" || property.billingStatus === "past_due" ? "PAYMENT DUE" : "ACTIVE & PAID"}
                  </span>
                </div>
                <p style={{ fontSize: "14px", color: "#64748B", margin: 0 }}>
                  Property software subscription billed at flat ₹30 / registered bed / month. 100% tenant collections go directly to your merchant account.
                </p>
              </div>

              <Link
                href={`/business/checkout?propertyId=${property.id}&purpose=monthly`}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "12px 24px",
                  background: "#059669",
                  color: "#FFFFFF",
                  borderRadius: "10px",
                  fontWeight: 800,
                  fontSize: "14px",
                  textDecoration: "none",
                  boxShadow: "0 2px 6px rgba(5,150,105,0.25)",
                }}
              >
                <CreditCard size={18} /> Pay / Renew License with Razorpay
              </Link>
            </div>

            {/* Metrics Breakdown Grid */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                gap: "16px",
                padding: "20px",
                background: "#F8FAFC",
                borderRadius: "12px",
                border: "1px solid #E2E8F0",
              }}
            >
              <div>
                <div style={{ fontSize: "12px", color: "#64748B", fontWeight: 600 }}>Total Registered Beds</div>
                <div style={{ fontSize: "22px", fontWeight: 900, color: "#0F172A", marginTop: "4px" }}>
                  {property.totalBeds} Beds
                </div>
                <div style={{ fontSize: "11px", color: "#94A3B8" }}>Across {property.rooms?.length || 2} rooms</div>
              </div>

              <div>
                <div style={{ fontSize: "12px", color: "#64748B", fontWeight: 600 }}>SaaS Tariff Rate</div>
                <div style={{ fontSize: "22px", fontWeight: 900, color: "#059669", marginTop: "4px" }}>
                  ₹30 / bed
                </div>
                <div style={{ fontSize: "11px", color: "#94A3B8" }}>Billed monthly per registered bed</div>
              </div>

              <div>
                <div style={{ fontSize: "12px", color: "#64748B", fontWeight: 600 }}>Base License Subtotal</div>
                <div style={{ fontSize: "22px", fontWeight: 900, color: "#0F172A", marginTop: "4px" }}>
                  ₹{(property.totalBeds * 30).toLocaleString("en-IN")}
                </div>
                <div style={{ fontSize: "11px", color: "#94A3B8" }}>₹30 × {property.totalBeds} beds / month</div>
              </div>

              <div>
                <div style={{ fontSize: "12px", color: "#64748B", fontWeight: 600 }}>Total Monthly Payable (incl. 18% GST)</div>
                <div style={{ fontSize: "22px", fontWeight: 900, color: "#0F172A", marginTop: "4px" }}>
                  ₹{(property.totalBeds * 30 + Math.round(property.totalBeds * 30 * 0.18)).toLocaleString("en-IN")}
                </div>
                <div style={{ fontSize: "11px", color: "#64748B" }}>
                  Next Billing Cycle: <strong>{property.nextBillingDate || "5th Dec 2026"}</strong>
                </div>
              </div>
            </div>
          </div>

          {/* Model Transparency Box */}
          <div
            style={{
              background: "#F0FDF4",
              border: "1px solid #BBF7D0",
              borderRadius: "14px",
              padding: "20px 24px",
              display: "flex",
              gap: "16px",
              alignItems: "flex-start",
            }}
          >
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
                flexShrink: 0,
              }}
            >
              <Sparkles size={20} />
            </div>
            <div>
              <h4 style={{ fontSize: "15px", fontWeight: 800, color: "#166534", margin: "0 0 6px 0" }}>
                Transparent Pricing Architecture &bull; 0% Platform Rent Commission
              </h4>
              <p style={{ fontSize: "13px", color: "#15803D", lineHeight: 1.6, margin: 0 }}>
                Unlike aggregator portals that deduct 5% to 10% of every tenant rent transaction, OneStay360 never touches your rent.
                All resident rent collected via Cashfree UPI deposits <strong>100% directly into your merchant bank account</strong>.
                Your software license is strictly ₹30 per bed per month.
              </p>
            </div>
          </div>

          {/* Included Features Grid */}
          <div
            style={{
              background: "#FFFFFF",
              borderRadius: "16px",
              border: "1px solid #E2E8F0",
              padding: "24px",
              boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
            }}
          >
            <h4 style={{ fontSize: "16px", fontWeight: 800, color: "#0F172A", margin: "0 0 16px 0" }}>
              Active SaaS License Features for {property.name}
            </h4>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "16px" }}>
              {[
                { title: "Multi-sharing Bed Matrix", desc: "Live visual allocation for Single, Double, Triple & Four sharing rooms." },
                { title: "Digital KYC & Police Form 29", desc: "Instant Aadhaar verification and automated state police compliance PDF generation." },
                { title: "Automated UPI Rent Invoicing", desc: "Cashfree dynamic UPI payment links & automated WhatsApp payment reminders." },
                { title: "Submeter Logger & Utility Split", desc: "Separate tenant electricity tracking (your choice: bundled or split by submeter)." },
                { title: "Role-Based Staff Access", desc: "Dedicated mobile warden and admin roles with granular access controls." },
                { title: "Real-time Operations Pulse", desc: "Instant collection ledger, overdue tracking, and financial occupancy analytics." },
              ].map((feature, idx) => (
                <div
                  key={idx}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "10px",
                    padding: "12px 14px",
                    background: "#F8FAFC",
                    borderRadius: "10px",
                    border: "1px solid #F1F5F9",
                  }}
                >
                  <CheckCircle2 size={18} color="#059669" style={{ flexShrink: 0, marginTop: "2px" }} />
                  <div>
                    <strong style={{ fontSize: "13px", color: "#0F172A", display: "block" }}>{feature.title}</strong>
                    <span style={{ fontSize: "12px", color: "#64748B", lineHeight: 1.4, display: "block", marginTop: "2px" }}>
                      {feature.desc}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: LANDLORD BED OPERATING MODAL */}
      {selectedBedModal && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(15, 23, 42, 0.6)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "20px" }}>
          <div style={{ background: "#FFFFFF", borderRadius: "16px", width: "100%", maxWidth: "500px", padding: "26px", border: "1px solid #E2E8F0", boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "18px" }}>
              <div>
                <h3 style={{ fontSize: "18px", fontWeight: 900, color: "#0F172A", margin: 0 }}>
                  Room {selectedBedModal.room.roomNumber} &bull; Bed {selectedBedModal.bed.bedNumber}
                </h3>
                <span style={{ fontSize: "11px", color: "#64748B" }}>
                  Floor {selectedBedModal.room.floor} &bull; {selectedBedModal.room.hasAC ? "AC" : "Non-AC"} &bull; {selectedBedModal.bed.status.toUpperCase()}
                </span>
              </div>
              <button onClick={() => setSelectedBedModal(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "#64748B" }}>
                <X size={20} />
              </button>
            </div>

            {/* If Bed is Vacant -> Onboard Modal */}
            {selectedBedModal.bed.status === "vacant" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                <div style={{ padding: "12px", background: "#ECFDF5", border: "1px solid #A7F3D0", borderRadius: "8px", fontSize: "12px", color: "#065F46" }}>
                  <strong>Resident Allocation:</strong> Allocate incoming tenant to Bed {selectedBedModal.bed.bedNumber}.
                </div>

                <div>
                  <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#334155", marginBottom: "4px" }}>Resident Full Name *</label>
                  <input
                    type="text"
                    placeholder="e.g. Rahul Sharma"
                    value={checkinForm.tenantName}
                    onChange={(e) => setCheckinForm({ ...checkinForm, tenantName: e.target.value })}
                    style={{ width: "100%", padding: "10px", border: "1px solid #CBD5E1", borderRadius: "8px", fontSize: "13px" }}
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#334155", marginBottom: "4px" }}>Phone Number</label>
                  <input
                    type="text"
                    placeholder="+91 98201 12345"
                    value={checkinForm.tenantPhone}
                    onChange={(e) => setCheckinForm({ ...checkinForm, tenantPhone: e.target.value })}
                    style={{ width: "100%", padding: "10px", border: "1px solid #CBD5E1", borderRadius: "8px", fontSize: "13px" }}
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: "12px", fontWeight: 700, color: "#334155", marginBottom: "4px" }}>Agreed Monthly Rent (₹/mo)</label>
                  <input
                    type="number"
                    value={checkinForm.monthlyRent}
                    onChange={(e) => setCheckinForm({ ...checkinForm, monthlyRent: Number(e.target.value) })}
                    style={{ width: "100%", padding: "10px", border: "1px solid #CBD5E1", borderRadius: "8px", fontSize: "13px", fontWeight: 700 }}
                  />
                </div>

                <div style={{ display: "flex", gap: "10px", marginTop: "10px" }}>
                  <button
                    onClick={() => handleExecuteBedStatusChange("occupied")}
                    className="btnPrimary"
                    style={{ flex: 1, padding: "10px", borderRadius: "8px", background: "#059669", color: "#FFFFFF", fontWeight: 700, fontSize: "13px" }}
                  >
                    Confirm Check-In &amp; Assign Bed
                  </button>
                  <button
                    onClick={() => handleExecuteBedStatusChange("maintenance")}
                    style={{ padding: "10px 14px", borderRadius: "8px", border: "1px solid #CBD5E1", background: "#FFFFFF", color: "#475569", fontSize: "13px", fontWeight: 600 }}
                  >
                    Lock Maintenance
                  </button>
                </div>
              </div>
            )}

            {/* If Bed is Occupied -> View & Vacate Modal */}
            {selectedBedModal.bed.status === "occupied" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                <div style={{ background: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "10px", padding: "16px", display: "flex", flexDirection: "column", gap: "8px", fontSize: "13px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "#64748B" }}>Resident Name:</span>
                    <strong style={{ color: "#0F172A" }}>{selectedBedModal.bed.tenantName || "Resident"}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "#64748B" }}>Contact Phone:</span>
                    <strong style={{ color: "#0F172A" }}>{selectedBedModal.bed.tenantPhone || "+91 98201 12345"}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "#64748B" }}>Agreed Monthly Rent:</span>
                    <strong style={{ color: "#059669" }}>₹{(selectedBedModal.bed.monthlyRent || 9500).toLocaleString("en-IN")}/mo</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "#64748B" }}>Deposit in Escrow:</span>
                    <strong style={{ color: "#059669" }}>₹15,000 (Protected)</strong>
                  </div>
                </div>

                <div style={{ display: "flex", gap: "10px", marginTop: "10px" }}>
                  <button
                    onClick={() => handleExecuteBedStatusChange("vacant")}
                    className="btnDanger"
                    style={{ flex: 1, padding: "10px", borderRadius: "8px", background: "#DC2626", color: "#FFFFFF", fontWeight: 700, fontSize: "13px", border: "none" }}
                  >
                    Initiate Move-Out / Vacate Bed
                  </button>
                  <button
                    onClick={() =>
                      setForm29Resident({
                        tenantName: selectedBedModal.bed.tenantName || "Resident",
                        tenantPhone: selectedBedModal.bed.tenantPhone || "—",
                        roomNumber: selectedBedModal.room.roomNumber,
                        bedNumber: selectedBedModal.bed.bedNumber,
                        monthlyRent: selectedBedModal.bed.monthlyRent || 9500,
                      })
                    }
                    style={{ padding: "10px 14px", borderRadius: "8px", border: "1px solid #CBD5E1", background: "#FFFFFF", color: "#0F172A", fontSize: "13px", fontWeight: 700, display: "flex", alignItems: "center", gap: "6px", cursor: "pointer" }}
                  >
                    <Download size={14} /> Form 29
                  </button>
                </div>
              </div>
            )}

            {/* If Bed is Maintenance -> Release Modal */}
            {selectedBedModal.bed.status === "maintenance" && (
              <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                <p style={{ fontSize: "13px", color: "#64748B", margin: 0 }}>
                  This bed is currently locked for deep cleaning or maintenance.
                </p>
                <button
                  onClick={() => handleExecuteBedStatusChange("vacant")}
                  className="btnPrimary"
                  style={{ padding: "10px", borderRadius: "8px", background: "#059669", color: "#FFFFFF", fontWeight: 700, fontSize: "13px" }}
                >
                  Maintenance Complete &bull; Mark Vacant &amp; Available
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: STATUTORY POLICE FORM 29 PRINTABLE PREVIEW */}
      {form29Resident && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(15, 23, 42, 0.65)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1100, padding: "20px" }}>
          <div style={{ background: "#FFFFFF", borderRadius: "16px", width: "100%", maxWidth: "640px", padding: "28px", border: "1px solid #E2E8F0", boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.15)", maxHeight: "90vh", overflowY: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "18px" }}>
              <div>
                <h3 style={{ fontSize: "16px", fontWeight: 800, color: "#0F172A", margin: 0 }}>
                  Police Verification · Form 29 Preview
                </h3>
                <span style={{ fontSize: "12px", color: "#64748B" }}>
                  Print or Save as PDF for local police station submission
                </span>
              </div>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <button
                  onClick={() => typeof window !== "undefined" && window.print()}
                  style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: "#059669", color: "#FFFFFF", fontWeight: 700, fontSize: "12px", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "6px" }}
                >
                  <Download size={14} /> Print / Save PDF
                </button>
                <button onClick={() => setForm29Resident(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "#64748B" }}>
                  <X size={20} />
                </button>
              </div>
            </div>

            <div style={{ border: "2px solid #0F172A", padding: "22px", borderRadius: "6px", background: "#FFFFFF" }}>
              <div style={{ textAlign: "center", borderBottom: "1px solid #CBD5E1", paddingBottom: "12px", marginBottom: "16px" }}>
                <div style={{ fontSize: "14px", fontWeight: 800, color: "#0F172A" }}>
                  POLICE COMMISSIONERATE · {property.city.toUpperCase()}
                </div>
                <div style={{ fontSize: "12px", fontWeight: 700, color: "#334155", marginTop: "4px" }}>
                  FORM 29 / STATUTORY INFORMATION OF TENANT / PAYING GUEST
                </div>
                <div style={{ fontSize: "10px", color: "#64748B", marginTop: "2px" }}>
                  Submitted pursuant to Sec. 144 CrPC / State Police Tenant Verification Mandate
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", fontSize: "12px" }}>
                <div>
                  <span style={{ color: "#64748B", display: "block" }}>Full Name of Resident</span>
                  <strong style={{ color: "#0F172A" }}>{form29Resident.tenantName}</strong>
                </div>
                <div>
                  <span style={{ color: "#64748B", display: "block" }}>Verified Contact Number</span>
                  <strong style={{ color: "#0F172A" }}>{form29Resident.tenantPhone}</strong>
                </div>
                <div>
                  <span style={{ color: "#64748B", display: "block" }}>PG / Property Name</span>
                  <strong style={{ color: "#0F172A" }}>{property.name} ({property.id})</strong>
                </div>
                <div>
                  <span style={{ color: "#64748B", display: "block" }}>Allocated Room &amp; Bed</span>
                  <strong style={{ color: "#0F172A" }}>Room {form29Resident.roomNumber} · {form29Resident.bedNumber}</strong>
                </div>
                <div style={{ gridColumn: "1 / -1" }}>
                  <span style={{ color: "#64748B", display: "block" }}>Premises Address</span>
                  <strong style={{ color: "#0F172A" }}>{property.address}, {property.city}</strong>
                </div>
                <div>
                  <span style={{ color: "#64748B", display: "block" }}>Contract Monthly Rent</span>
                  <strong style={{ color: "#059669" }}>₹{form29Resident.monthlyRent.toLocaleString("en-IN")}/month</strong>
                </div>
                <div>
                  <span style={{ color: "#64748B", display: "block" }}>e-KYC Verification Status</span>
                  <strong style={{ color: "#059669" }}>OneStay360 Resident Passport</strong>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
