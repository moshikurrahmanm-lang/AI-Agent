import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import type { DatabaseInstance } from "better-sqlite3";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface SkillStep {
  tool: string;
  args: Record<string, unknown>;
  note?: string;
}

export interface LearnedSkillRecord {
  id: string;
  name: string;
  triggerPhrases: string[];
  description: string;
  steps: SkillStep[];
  learnedFrom: string;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
  lastUsedAt?: string;
}

export interface LearningEpisodeRecord {
  id: string;
  userCommand: string;
  gapReason: string;
  learnedSkillId?: string;
  resolutionSummary: string;
  status: "learned" | "executed";
  createdAt: string;
}

interface RawSkillRow {
  id: string;
  name: string;
  trigger_phrases: string;
  description: string;
  steps_json: string;
  learned_from: string;
  usage_count: number;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
}

interface RawEpisodeRow {
  id: string;
  user_command: string;
  gap_reason: string;
  learned_skill_id: string | null;
  resolution_summary: string;
  status: string;
  created_at: string;
}

let dbInstance: DatabaseInstance | null = null;

function getDb(): DatabaseInstance {
  if (dbInstance) return dbInstance;

  const dataDir = path.resolve(__dirname, "..", "data");
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const dbPath = path.join(dataDir, "mayra-brain.db");
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS learned_skills (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      trigger_phrases TEXT NOT NULL,
      description TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      learned_from TEXT NOT NULL,
      usage_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS learning_episodes (
      id TEXT PRIMARY KEY,
      user_command TEXT NOT NULL,
      gap_reason TEXT NOT NULL,
      learned_skill_id TEXT,
      resolution_summary TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  dbInstance = db;
  return db;
}

function mapSkillRow(row: RawSkillRow): LearnedSkillRecord {
  let triggers: string[] = [];
  let steps: SkillStep[] = [];
  try {
    const parsedTriggers = JSON.parse(row.trigger_phrases);
    if (Array.isArray(parsedTriggers)) {
      triggers = parsedTriggers.map((t) => String(t)).filter(Boolean);
    }
  } catch {
    triggers = [];
  }
  try {
    const parsedSteps = JSON.parse(row.steps_json);
    if (Array.isArray(parsedSteps)) {
      steps = parsedSteps
        .filter((s): s is SkillStep => Boolean(s) && typeof s === "object" && typeof s.tool === "string")
        .map((s) => ({
          tool: s.tool,
          args: s.args && typeof s.args === "object" ? s.args : {},
          note: typeof s.note === "string" ? s.note : undefined,
        }));
    }
  } catch {
    steps = [];
  }

  return {
    id: row.id,
    name: row.name,
    triggerPhrases: triggers,
    description: row.description,
    steps,
    learnedFrom: row.learned_from,
    usageCount: row.usage_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at || undefined,
  };
}

function mapEpisodeRow(row: RawEpisodeRow): LearningEpisodeRecord {
  return {
    id: row.id,
    userCommand: row.user_command,
    gapReason: row.gap_reason,
    learnedSkillId: row.learned_skill_id || undefined,
    resolutionSummary: row.resolution_summary,
    status: row.status === "executed" ? "executed" : "learned",
    createdAt: row.created_at,
  };
}

export function listLearnedSkills(limit: number = 50): LearnedSkillRecord[] {
  const db = getDb();
  const rows = db
    .prepare<[number], RawSkillRow>(
      `SELECT id, name, trigger_phrases, description, steps_json, learned_from, usage_count, created_at, updated_at, last_used_at
       FROM learned_skills
       ORDER BY updated_at DESC
       LIMIT ?`,
    )
    .all(Math.min(Math.max(limit, 1), 100));
  return rows.map(mapSkillRow);
}

export function listLearningEpisodes(limit: number = 25): LearningEpisodeRecord[] {
  const db = getDb();
  const rows = db
    .prepare<[number], RawEpisodeRow>(
      `SELECT id, user_command, gap_reason, learned_skill_id, resolution_summary, status, created_at
       FROM learning_episodes
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .all(Math.min(Math.max(limit, 1), 100));
  return rows.map(mapEpisodeRow);
}

export function findLearnedSkill(idOrName: string): LearnedSkillRecord | null {
  const db = getDb();
  const clean = idOrName.trim();
  if (!clean) return null;

  const exactById = db
    .prepare<[string], RawSkillRow>(
      `SELECT id, name, trigger_phrases, description, steps_json, learned_from, usage_count, created_at, updated_at, last_used_at
       FROM learned_skills WHERE id = ?`,
    )
    .get(clean);
  if (exactById) return mapSkillRow(exactById);

  const all = listLearnedSkills(100);
  const lower = clean.toLowerCase();
  return (
    all.find(
      (s) =>
        s.name.toLowerCase() === lower ||
        s.name.toLowerCase().includes(lower) ||
        s.triggerPhrases.some((p) => p.toLowerCase() === lower || lower.includes(p.toLowerCase())),
    ) || null
  );
}

export function saveLearnedSkill(input: {
  id?: string;
  name: string;
  triggerPhrases: string[];
  description: string;
  steps: SkillStep[];
  learnedFrom?: string;
}): LearnedSkillRecord {
  const db = getDb();
  const now = new Date().toISOString();
  const cleanName = input.name.trim().slice(0, 120) || "Custom Skill";
  const cleanTriggers = Array.from(
    new Set(
      input.triggerPhrases
        .map((p) => p.trim().slice(0, 120))
        .filter(Boolean),
    ),
  ).slice(0, 12);
  if (cleanTriggers.length === 0) {
    cleanTriggers.push(cleanName.toLowerCase());
  }
  const cleanDesc = input.description.trim().slice(0, 400) || cleanName;
  const cleanSteps = input.steps.slice(0, 10).map((s) => ({
    tool: String(s.tool).trim().slice(0, 60),
    args: s.args && typeof s.args === "object" ? s.args : {},
    note: typeof s.note === "string" ? s.note.trim().slice(0, 160) : undefined,
  }));
  const learnedFrom = (input.learnedFrom || "auto-learned").trim().slice(0, 60);

  const existing = input.id ? findLearnedSkill(input.id) : findLearnedSkill(cleanName);
  if (existing) {
    db.prepare<[string, string, string, string, string, string, string]>(
      `UPDATE learned_skills
       SET name = ?, trigger_phrases = ?, description = ?, steps_json = ?, learned_from = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      cleanName,
      JSON.stringify(cleanTriggers),
      cleanDesc,
      JSON.stringify(cleanSteps),
      learnedFrom,
      now,
      existing.id,
    );
    return findLearnedSkill(existing.id)!;
  }

  const newId = crypto.randomUUID();
  db.prepare<[string, string, string, string, string, string, string, string]>(
    `INSERT INTO learned_skills (id, name, trigger_phrases, description, steps_json, learned_from, usage_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).run(
    newId,
    cleanName,
    JSON.stringify(cleanTriggers),
    cleanDesc,
    JSON.stringify(cleanSteps),
    learnedFrom,
    now,
    now,
  );
  return findLearnedSkill(newId)!;
}

export function markSkillUsed(id: string): LearnedSkillRecord | null {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare<[string, string, string]>(
    `UPDATE learned_skills
     SET usage_count = usage_count + 1, last_used_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(now, now, id);
  return findLearnedSkill(id);
}

export function deleteLearnedSkill(id: string): boolean {
  const db = getDb();
  const res = db.prepare<[string]>(`DELETE FROM learned_skills WHERE id = ?`).run(id);
  return res.changes > 0;
}

export function logLearningEpisode(input: {
  userCommand: string;
  gapReason: string;
  learnedSkillId?: string;
  resolutionSummary: string;
  status?: "learned" | "executed";
}): LearningEpisodeRecord {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const status = input.status === "executed" ? "executed" : "learned";

  db.prepare<[string, string, string, string | null, string, string, string]>(
    `INSERT INTO learning_episodes (id, user_command, gap_reason, learned_skill_id, resolution_summary, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.userCommand.trim().slice(0, 400),
    input.gapReason.trim().slice(0, 300),
    input.learnedSkillId || null,
    input.resolutionSummary.trim().slice(0, 400),
    status,
    now,
  );

  return {
    id,
    userCommand: input.userCommand.trim().slice(0, 400),
    gapReason: input.gapReason.trim().slice(0, 300),
    learnedSkillId: input.learnedSkillId,
    resolutionSummary: input.resolutionSummary.trim().slice(0, 400),
    status,
    createdAt: now,
  };
}
