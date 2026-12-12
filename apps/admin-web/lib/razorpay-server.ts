import { db } from "@/lib/firebase";
import { doc, getDoc } from "firebase/firestore";
import crypto from "crypto";

export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
}

export interface LicenseQuote {
  totalBeds: number;
  pricePerBed: number;
  planName: string;
  baseAmount: number;
  discountAmount: number;
  appliedPromo: string | null;
  gstAmount: number;
  totalAmount: number;
  includeGst: boolean;
}

/**
 * Resolve Razorpay API credentials from environment variables or Firestore settings.
 */
export async function getRazorpayCredentials(businessId?: string): Promise<RazorpayCredentials | null> {
  let keyId = (process.env.RAZORPAY_KEY_ID || "").trim();
  let keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();

  if (!keyId || !keySecret) {
    try {
      const platSnap = await getDoc(doc(db, "system", "razorpay_platform"));
      if (platSnap.exists()) {
        const data = platSnap.data();
        keyId = keyId || (data?.keyId || data?.key_id || "").toString().trim();
        keySecret = keySecret || (data?.keySecret || data?.key_secret || "").toString().trim();
      }
    } catch (e) {
      console.warn("Could not read system/razorpay_platform:", e);
    }
  }

  if ((!keyId || !keySecret) && businessId) {
    try {
      const privSnap = await getDoc(doc(db, "businesses", businessId, "settings", "razorpay_private"));
      if (privSnap.exists()) {
        const data = privSnap.data();
        keyId = keyId || (data?.keyId || data?.key_id || "").toString().trim();
        keySecret = keySecret || (data?.keySecret || data?.key_secret || "").toString().trim();
      }
    } catch (e) {
      console.warn("Could not read business razorpay_private:", e);
    }
  }

  if (!keyId || !keySecret) return null;
  return { keyId, keySecret };
}

/**
 * Compute authoritative bed-based SaaS license quote using Firestore property/business records.
 */
export async function computeServerLicenseQuote(params: {
  businessId: string;
  propertyId: string;
  promoCode?: string;
  includeGst?: boolean;
}): Promise<LicenseQuote> {
  const { businessId, propertyId, promoCode, includeGst = true } = params;

  let totalBeds = 0;
  let pricePerBed = 30;
  let planName = "Standard SaaS Plan";

  // 1. Authoritative property record (business subcollection, then root fallback)
  try {
    const propSnap = await getDoc(doc(db, "businesses", businessId, "properties", propertyId));
    if (propSnap.exists()) {
      const d = propSnap.data() as any;
      totalBeds = Number(d?.totalBeds || d?.totals?.beds || 0);
      if (typeof d?.plan?.pricePerBedInr === "number" && d.plan.pricePerBedInr > 0) {
        pricePerBed = Number(d.plan.pricePerBedInr);
      }
      if (d?.plan?.name) planName = String(d.plan.name);
    } else {
      const rootPropSnap = await getDoc(doc(db, "properties", propertyId));
      if (rootPropSnap.exists()) {
        const d = rootPropSnap.data() as any;
        totalBeds = Number(d?.totalBeds || d?.totals?.beds || 0);
      }
    }
  } catch (e) {
    console.warn("Could not read property for quote:", e);
  }

  // 2. Check business plan snapshot if present
  try {
    const bizSnap = await getDoc(doc(db, "businesses", businessId));
    if (bizSnap.exists()) {
      const bizData = bizSnap.data() as any;
      if (typeof bizData?.plan?.pricePerBedInr === "number" && bizData.plan.pricePerBedInr > 0) {
        pricePerBed = Number(bizData.plan.pricePerBedInr);
      }
      if (bizData?.plan?.name) planName = String(bizData.plan.name);
    }
  } catch (e) {
    console.warn("Could not read business plan for quote:", e);
  }

  if (!Number.isFinite(totalBeds) || totalBeds <= 0) {
    throw new Error("Property has no registered beds for license billing.");
  }

  const baseAmount = totalBeds * pricePerBed;
  let discountAmount = 0;
  let appliedPromo: string | null = null;

  // 3. Validate promo code if provided
  if (promoCode && typeof promoCode === "string" && promoCode.trim().length > 0) {
    const codeClean = promoCode.trim().toUpperCase();
    let matchedInDb = false;

    try {
      const promoSnap = await getDoc(doc(db, "promos", codeClean));
      if (promoSnap.exists()) {
        matchedInDb = true;
        const p = promoSnap.data() as any;
        const nowMs = Date.now();
        const validFromMs = p?.validFrom?.toMillis ? p.validFrom.toMillis() : 0;
        const validToMs = p?.validTo?.toMillis ? p.validTo.toMillis() : Infinity;

        if (p.status !== "active") {
          throw new Error("Promo code is inactive.");
        }
        if (nowMs < validFromMs) {
          throw new Error("Promo code has not started yet.");
        }
        if (nowMs > validToMs) {
          throw new Error("Promo code has expired.");
        }

        const minAmount = Number(p.minAmount ?? p.constraints?.minAmount ?? 0);
        if (minAmount > 0 && baseAmount < minAmount) {
          throw new Error(`Minimum license subtotal of ₹${minAmount} required for ${codeClean}.`);
        }

        const type = p.type || p.discount?.type || "flat";
        const val = Number(p.value ?? p.discount?.value ?? 0);
        const maxCap = Number(p.maxDiscount ?? p.discount?.maxAmount ?? p.discount?.maxDiscount ?? 0);

        if (type === "percentage") {
          discountAmount = Math.floor((baseAmount * val) / 100);
          if (maxCap > 0) discountAmount = Math.min(discountAmount, maxCap);
        } else {
          discountAmount = val;
          if (maxCap > 0) discountAmount = Math.min(discountAmount, maxCap);
        }
        discountAmount = Math.min(baseAmount, Math.max(0, discountAmount));
        appliedPromo = codeClean;
      }
    } catch (e: any) {
      if (matchedInDb) {
        throw e;
      }
      // promos collection may require auth/admin SDK; check built-in launch promos if unreadable
    }

    if (!matchedInDb) {
      if (codeClean === "WELCOME50" || codeClean === "ONESTAY50") {
        discountAmount = Math.round(baseAmount * 0.5);
        appliedPromo = codeClean;
      } else if (codeClean === "LAUNCH30" || codeClean === "START30") {
        discountAmount = Math.min(baseAmount, 30);
        appliedPromo = codeClean;
      } else {
        throw new Error("Promo code not valid or expired.");
      }
    }
  }

  const discountedBase = Math.max(1, baseAmount - discountAmount);
  const gstAmount = includeGst ? Math.round(discountedBase * 0.18) : 0;
  const totalAmount = discountedBase + gstAmount;

  return {
    totalBeds,
    pricePerBed,
    planName,
    baseAmount,
    discountAmount,
    appliedPromo,
    gstAmount,
    totalAmount,
    includeGst,
  };
}

/**
 * Verify Razorpay HMAC-SHA256 payment signature.
 */
export function verifyRazorpaySignature(
  orderId: string,
  paymentId: string,
  razorpaySignature: string,
  keySecret: string
): boolean {
  const expected = crypto
    .createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(razorpaySignature));
  } catch {
    return false;
  }
}
