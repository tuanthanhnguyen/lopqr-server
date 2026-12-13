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
};
export type RoomSummary = { id: string; label: string; issuedAt: number | null; revision: number };
export type Snapshot = {
  courses: Course[];
  sessions: Session[];
  rooms: RoomSummary[];
  courseId: string;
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
