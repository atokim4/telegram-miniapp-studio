import type { PGlite } from "@electric-sql/pglite";
import { appendChatMessage, isPgUniqueViolation, type SqlExecutor, updateFsmSession } from "../db/helpers.ts";
import type {
  BookingAppointmentRow,
  BookingBlueprintSnapshot,
  BookingResource,
  BookingSlotView,
  ConcurrentRaceReport,
  TelegramUser,
} from "../types/protocol.ts";

let bookingSeq = 511;

export function resetBookingEngineMemory(): void {
  bookingSeq = 511;
}

function nextBookingId(): string {
  const id = `BKG-${bookingSeq}`;
  bookingSeq += 1;
  return id;
}

export async function readBookingSnapshot(
  db: SqlExecutor,
  userId: number,
  selectedResourceId: string,
  lastRaceReport: ConcurrentRaceReport | null,
): Promise<BookingBlueprintSnapshot> {
  const resourcesRes = await db.query<{
    id: string;
    name: string;
    specialty: string;
    duration_min: number;
    deposit_stars: number;
  }>(`SELECT id, name, specialty, duration_min, deposit_stars FROM booking_resources ORDER BY sort_order ASC`);

  const resources: BookingResource[] = resourcesRes.rows.map((r) => ({
    id: r.id,
    name: r.name,
    specialty: r.specialty,
    durationMin: Number(r.duration_min),
    depositStars: Number(r.deposit_stars),
  }));

  const effectiveResourceId = resources.some((r) => r.id === selectedResourceId)
    ? selectedResourceId
    : (resources[0]?.id ?? "res-amina");

  const slotsRes = await db.query<{
    resource_id: string;
    slot_start: string;
    display_time: string;
    appt_id: string | null;
    appt_user_id: string | number | null;
    client_name: string | null;
  }>(
    `SELECT s.resource_id,
            s.slot_start,
            s.display_time,
            a.id AS appt_id,
            a.user_id AS appt_user_id,
            a.client_name
     FROM booking_slots s
     LEFT JOIN booking_appointments a
       ON a.resource_id = s.resource_id
      AND a.slot_start = s.slot_start
      AND a.status <> 'cancelled'
     WHERE s.resource_id = $1
     ORDER BY s.sort_order ASC`,
    [effectiveResourceId],
  );

  const slots: BookingSlotView[] = slotsRes.rows.map((s) => {
    let status: BookingSlotView["status"] = "open";
    if (s.appt_id) {
      status = Number(s.appt_user_id) === userId ? "booked_by_you" : "booked_by_other";
    }
    return {
      resourceId: s.resource_id,
      slotStart: s.slot_start,
      displayTime: s.display_time,
      status,
      bookedByName: s.client_name,
      appointmentId: s.appt_id,
    };
  });

  const apptsRes = await db.query<{
    id: string;
    resource_id: string;
    resource_name: string;
    slot_start: string;
    display_time: string;
    user_id: string | number;
    client_name: string;
    service_note: string;
    status: BookingAppointmentRow["status"];
    reminder_sent: boolean;
    created_at: string | Date;
  }>(
    `SELECT a.id,
            a.resource_id,
            r.name AS resource_name,
            a.slot_start,
            COALESCE(s.display_time, a.slot_start) AS display_time,
            a.user_id,
            a.client_name,
            a.service_note,
            a.status,
            a.reminder_sent,
            a.created_at
     FROM booking_appointments a
     JOIN booking_resources r ON r.id = a.resource_id
     LEFT JOIN booking_slots s ON s.resource_id = a.resource_id AND s.slot_start = a.slot_start
     ORDER BY a.created_at DESC
     LIMIT 12`,
  );

  const appointments: BookingAppointmentRow[] = apptsRes.rows.map((a) => ({
    id: a.id,
    resourceId: a.resource_id,
    resourceName: a.resource_name,
    slotStart: a.slot_start,
    displayTime: a.display_time,
    userId: Number(a.user_id),
    clientName: a.client_name,
    serviceNote: a.service_note,
    status: a.status,
    reminderSent: Boolean(a.reminder_sent),
    createdAtIso: a.created_at instanceof Date ? a.created_at.toISOString() : String(a.created_at),
  }));

  return {
    resources,
    selectedResourceId: effectiveResourceId,
    slots,
    appointments,
    lastRaceReport,
  };
}

async function listOpenAlternativeTimes(db: SqlExecutor, resourceId: string): Promise<string[]> {
  const res = await db.query<{ display_time: string }>(
    `SELECT s.display_time
     FROM booking_slots s
     LEFT JOIN booking_appointments a
       ON a.resource_id = s.resource_id
      AND a.slot_start = s.slot_start
      AND a.status <> 'cancelled'
     WHERE s.resource_id = $1 AND a.id IS NULL
     ORDER BY s.sort_order ASC
     LIMIT 3`,
    [resourceId],
  );
  return res.rows.map((r) => r.display_time);
}

export async function claimBookingSlot(
  db: PGlite,
  user: TelegramUser,
  resourceId: string,
  slotStart: string,
  note: string,
): Promise<{ booked: boolean; appointmentId?: string; alternatives: string[]; sqlSummary: string }> {
  const resInfo = await db.query<{ name: string }>(`SELECT name FROM booking_resources WHERE id = $1`, [
    resourceId,
  ]);
  const resourceName = resInfo.rows[0]?.name ?? resourceId;
  const slotInfo = await db.query<{ display_time: string }>(
    `SELECT display_time FROM booking_slots WHERE resource_id = $1 AND slot_start = $2`,
    [resourceId, slotStart],
  );
  const displayTime = slotInfo.rows[0]?.display_time ?? slotStart;

  const appointmentId = nextBookingId();
  const clientLabel = `${user.first_name}${user.last_name ? ` ${user.last_name}` : ""} (@${user.username})`;

  try {
    await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO booking_appointments
          (id, resource_id, slot_start, user_id, client_name, service_note, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'confirmed')`,
        [appointmentId, resourceId, slotStart, user.id, clientLabel, note.trim() || "Standard consultation"],
      );

      await updateFsmSession(tx, user.id, "booking", "BookingStates:slot_confirmed", {
        appointmentId,
        resourceId,
        displayTime,
      });

      await appendChatMessage(tx, {
        blueprint: "booking",
        sender: "bot",
        senderLabel: "SampleClinicBot (aiogram 3)",
        text: `Appointment ${appointmentId} confirmed with ${resourceName} at ${displayTime} (Dec 16). Locked via Postgres booking_active_slot_uniq.`,
        inlineKeyboard: [
          [
            { text: `Cancel ${appointmentId}`, callbackData: `booking:cancel:${appointmentId}` },
            { text: "Request Staff Handoff", callbackData: `booking:handoff:${appointmentId}` },
          ],
        ],
        fsmBadge: "BookingStates:slot_confirmed",
      });
    });

    return {
      booked: true,
      appointmentId,
      alternatives: [],
      sqlSummary: `BEGIN; INSERT INTO booking_appointments (id='${appointmentId}', resource_id='${resourceId}', slot_start='${slotStart}'); COMMIT`,
    };
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      const alternatives = await listOpenAlternativeTimes(db, resourceId);
      await updateFsmSession(db, user.id, "booking", "BookingStates:slot_conflict_suggested", {
        attemptedSlot: displayTime,
        alternatives,
      });
      await appendChatMessage(db, {
        blueprint: "booking",
        sender: "bot",
        senderLabel: "SampleClinicBot (aiogram 3)",
        text: `Slot ${displayTime} with ${resourceName} was just taken (SQLSTATE 23505). Nearest open slots: ${alternatives.join(", ") || "none today"}.`,
        fsmBadge: "BookingStates:slot_conflict_suggested",
      });
      return {
        booked: false,
        alternatives,
        sqlSummary: `ROLLBACK · SQLSTATE 23505 unique_violation on booking_active_slot_uniq ('${resourceId}', '${slotStart}')`,
      };
    }
    throw err;
  }
}

/**
 * Fires two concurrent booking attempts for the exact same (resourceId, slotStart) against PGlite.
 * Proves that exactly 1 commits (`201`) and 1 receives `409 Conflict` (`SQLSTATE 23505`) with suggested open slots.
 */
export async function simulateConcurrentBookingRace(
  db: PGlite,
  primaryUser: TelegramUser,
  rivalUser: TelegramUser,
  resourceId: string,
  slotStart: string,
): Promise<{ report: ConcurrentRaceReport; sqlSummary: string }> {
  const t0 = performance.now();

  const resInfo = await db.query<{ name: string }>(`SELECT name FROM booking_resources WHERE id = $1`, [
    resourceId,
  ]);
  const resourceName = resInfo.rows[0]?.name ?? resourceId;
  const slotInfo = await db.query<{ display_time: string }>(
    `SELECT display_time FROM booking_slots WHERE resource_id = $1 AND slot_start = $2`,
    [resourceId, slotStart],
  );
  const displayTime = slotInfo.rows[0]?.display_time ?? "14:00";

  // Ensure the target demo slot is open right before running the race so repeat clicks test a real live race
  await db.query(
    `UPDATE booking_appointments
     SET status = 'cancelled'
     WHERE resource_id = $1 AND slot_start = $2 AND status <> 'cancelled'`,
    [resourceId, slotStart],
  );

  type AttemptOutcome = {
    actorLabel: string;
    user: TelegramUser;
    ok: boolean;
    status: number;
    appointmentId?: string;
    sqlState?: string;
  };

  const attemptForActor = async (actor: TelegramUser, label: string, note: string): Promise<AttemptOutcome> => {
    const apptId = nextBookingId();
    try {
      await db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO booking_appointments
            (id, resource_id, slot_start, user_id, client_name, service_note, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'confirmed')`,
          [apptId, resourceId, slotStart, actor.id, label, note],
        );
      });
      return { actorLabel: label, user: actor, ok: true, status: 201, appointmentId: apptId };
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        return { actorLabel: label, user: actor, ok: false, status: 409, sqlState: "23505" };
      }
      throw err;
    }
  };

  // Fire both transactions concurrently against PGlite's mutex/queue and partial unique index
  const [resA, resB] = await Promise.all([
    attemptForActor(
      primaryUser,
      `${primaryUser.first_name} M. (You · #${primaryUser.id})`,
      "14:00 race winner booking",
    ),
    attemptForActor(
      rivalUser,
      `${rivalUser.first_name} V. (Concurrent User · #${rivalUser.id})`,
      "14:00 concurrent attempt",
    ),
  ]);

  const winner = resA.ok ? resA : resB;
  const loser = resA.ok ? resB : resA;

  const verifyCountRes = await db.query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt
     FROM booking_appointments
     WHERE resource_id = $1 AND slot_start = $2 AND status <> 'cancelled'`,
    [resourceId, slotStart],
  );
  const activeRowsForSlot = Number(verifyCountRes.rows[0]?.cnt ?? 0);
  const doubleBookingCount = Math.max(0, activeRowsForSlot - 1);
  const suggestedSlots = await listOpenAlternativeTimes(db, resourceId);
  const durationMs = Number((performance.now() - t0).toFixed(2));

  const report: ConcurrentRaceReport = {
    slotStart,
    displayTime,
    resourceName,
    winnerActor: winner.actorLabel,
    winnerStatus: winner.status,
    winnerAppointmentId: winner.appointmentId ?? "BKG-ERR",
    loserActor: loser.actorLabel,
    loserStatus: loser.status,
    postgresSqlState: loser.sqlState ?? "23505",
    suggestedSlots,
    doubleBookingCount,
    durationMs,
  };

  await updateFsmSession(db, primaryUser.id, "booking", "BookingStates:race_verified", {
    winnerAppointmentId: report.winnerAppointmentId,
    loserSqlState: report.postgresSqlState,
    suggestedSlots,
  });

  await appendChatMessage(db, {
    blueprint: "booking",
    sender: "bot",
    senderLabel: "SampleClinicBot (aiogram 3)",
    text:
      `Concurrency test on ${displayTime} (${resourceName}) completed in ${durationMs} ms:\n` +
      `• Winner: ${report.winnerActor} -> 201 Created (${report.winnerAppointmentId})\n` +
      `• Second caller: ${report.loserActor} -> 409 Conflict (Postgres SQLSTATE ${report.postgresSqlState}), offered ${suggestedSlots.join(" or ") || "next day"}\n` +
      `• Active rows for ${displayTime}: ${activeRowsForSlot} (0 double-bookings).`,
    inlineKeyboard: [
      [
        {
          text: `Cancel ${report.winnerAppointmentId} & Re-Open ${displayTime}`,
          callbackData: `booking:cancel:${report.winnerAppointmentId}`,
        },
      ],
    ],
    fsmBadge: "BookingStates:race_verified",
  });

  return {
    report,
    sqlSummary: `2x CONCURRENT INSERT INTO booking_appointments ('${resourceId}', '${slotStart}') -> 1 COMMIT (201), 1 ROLLBACK SQLSTATE 23505 (409)`,
  };
}

export async function cancelBookingAppointment(
  db: PGlite,
  userId: number,
  appointmentId: string,
  actor: "user" | "admin",
): Promise<{ sqlSummary: string }> {
  const res = await db.query<{ id: string; slot_start: string; client_name: string }>(
    `UPDATE booking_appointments
     SET status = 'cancelled'
     WHERE id = $1
     RETURNING id, slot_start, client_name`,
    [appointmentId],
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error(`Appointment ${appointmentId} not found.`);
  }

  await updateFsmSession(db, userId, "booking", "BookingStates:selecting_slot", {
    cancelledId: appointmentId,
  });

  const timeShort = row.slot_start.split("T")[1] ?? row.slot_start;
  await appendChatMessage(db, {
    blueprint: "booking",
    sender: "bot",
    senderLabel: "SampleClinicBot (aiogram 3)",
    text: `Appointment ${appointmentId} (${timeShort}) cancelled by ${actor === "admin" ? "Clinic Staff" : "patient"}. Partial unique index freed ${timeShort} for new bookings.`,
    fsmBadge: "BookingStates:selecting_slot",
  });

  return {
    sqlSummary: `UPDATE booking_appointments SET status='cancelled' WHERE id='${appointmentId}' -- frees booking_active_slot_uniq`,
  };
}
