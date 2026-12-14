/** Shapes the agency's /api/mobile endpoints answer with (kept in step with src/lib/mobile on the server). */

export interface Profile {
  userId: string;
  staffId: string;
  firstName: string;
  lastName: string;
  title: string;
  email: string;
  organizationName: string;
}

export type LoginResponse =
  | { ok: true; token: string; unlockSecret: string; expiresAt: string; profile: Profile }
  | { ok: true; twoStep: true; challenge: string };

export interface Service { agreementId: string; serviceCode: string; modifiers: string[]; label: string; unitsLeft: number; endDate: string }
export interface Client {
  personId: string;
  name: string;
  firstName: string;
  oriented: boolean;
  hasSigningCode: boolean;
  services: Service[];
  location: { label: string; address: string | null; lat: number | null; lng: number | null; posCode: string } | null;
  tasks: { code: string; label: string }[];
}
export interface Shift { shiftId: string; personId: string; clientName: string; agreementId: string; serviceCode: string; serviceLabel: string; startAt: string; endAt: string; status: string; visitId: string | null }
export interface Today {
  now: string;
  today: string;
  tomorrow: string;
  geofenceMeters: number;
  shifts: Shift[];
  clients: Client[];
  openVisit: { visitId: string; personId: string; clientName: string; serviceCode: string; clockInAt: string; gpsPending: boolean } | null;
}

export interface OpenShift { offerId: string; shiftId: string; clientName: string; city: string | null; serviceCode: string; serviceLabel: string; startAt: string; endAt: string; hours: number; expiresAt: string }

export type TaskStatus = "planned" | "met" | "partial" | "not_met";
export interface Gps { lat: number; lng: number; accuracy: number | null }

export type QueuedOp =
  | { type: "clock_in"; clientEventId: string; recordedAt: string; offline: boolean; gps: Gps | null; personId: string; serviceAgreementId: string; placeOfService: string }
  | { type: "clock_out"; clientEventId: string; recordedAt: string; offline: boolean; gps: Gps | null; visitId?: string; clockInEventId?: string; tasks: Record<string, TaskStatus>; narrative: string; signature: { mode: "pin"; code: string } | { mode: "unable"; reason: string } }
  | { type: "service_note"; clientEventId: string; recordedAt: string; offline: boolean; gps: Gps | null; visitId?: string; clockInEventId?: string; tasks: Record<string, TaskStatus>; narrative: string }
  /** A spoken shift note. The audio sits in the app's private cache until the agency has it, then is deleted. Uploaded on its own, never through /sync. */
  | { type: "voice_note"; clientEventId: string; recordedAt: string; offline: boolean; gps: null; visitId?: string; clockInEventId?: string; fileUri: string; durationMs: number; mimeType: string };

/** Records sent through /api/mobile/evv/sync (voice notes go to their own upload). */
export type SyncOp = Exclude<QueuedOp, { type: "voice_note" }>;

export type ConflictReason = "voided" | "closed" | "edited_by_office" | "signed_locked";

export type SyncResult =
  | { clientEventId: string; status: "applied" | "duplicate"; visitId: string; warning?: string }
  | { clientEventId: string; status: "conflict"; visitId: string; reason: ConflictReason; message: string }
  | { clientEventId: string; status: "retry" | "pending"; message: string }
  | { clientEventId: string | null; status: "rejected"; message: string; field?: string };
