export const CAMERA_STALE_MS = 180000;
export type CameraSyncState = "clean" | "pending" | "review" | "stale" | "unpaired";
export type CameraSyncInfo = {
  state: CameraSyncState;
  lastSeenAt: number | null;
  lastCleanAt: number | null;
  pendingCount: number | null;
  reviewCount: number | null;
  flagged: boolean;
};
export type UserRole = "admin" | "instructor";
export type Student = { mssv: string; name: string; group: string };
export type Member = Student & { scanned: number | null; received: number | null; status: "ontime" | "late" | null };
export type Course = { id: string; code: string; title: string; sample: number; size: number; created: number };
export type Session = {
  id: string;
  courseId: string;
  starts: number;
  late: number;
  closesAt: number | null;
  closed: number | null;
  roomId: string | null;
  roomLabel: string | null;
  seriesId: string | null;
  size: number;
  present: number;
  cameraSync: CameraSyncInfo | null;
  closeCacheFlagged: boolean;
};
export type RoomSummary = {
  id: string;
  label: string;
  issuedAt: number | null;
  revision: number;
  lastSeenAt: number | null;
  lastCleanAt: number | null;
  pendingCount: number | null;
  reviewCount: number | null;
  ownerUsername?: string | null;
  canDelete?: boolean;
};
export type Snapshot = {
  courses: Course[];
  sessions: Session[];
  rooms: RoomSummary[];
  courseId: string | null;
  sessionId: string | null;
  students: Student[];
  members: Member[];
  now: number;
};
export type SessionHours = {
  starts: number;
  late: number;
  closesAt?: number | null;
  roomId?: string | null;
  repeatWeeks?: number;
};
