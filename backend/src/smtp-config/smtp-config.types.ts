import type { SmtpSecurity } from "./smtp-host";

export interface SmtpConfigInput {
  smtpHostname: string;
  smtpPort: number;
  smtpSecurity: SmtpSecurity;
  smtpUsername: string;
  smtpPassword: string;
  senderEmail: string;
  /** Optional display name; absent or blank stores NULL (the bare-address behaviour). */
  senderName?: string | null;
}

export interface SmtpConfigUpdateInput {
  smtpHostname?: string;
  smtpPort?: number;
  smtpSecurity?: SmtpSecurity;
  smtpUsername?: string;
  smtpPassword?: string;
  senderEmail?: string;
  /** Absent: untouched. `""` or null: the name is removed. */
  senderName?: string | null;
  isActive?: boolean;
  lastCheckAt?: Date | null;
  lastCheckOk?: boolean | null;
  lastCheckError?: string | null;
}

export interface SmtpConfigRecord {
  id: string;
  userId: string;
  smtpHostname: string;
  smtpPort: number;
  smtpSecurity: SmtpSecurity;
  smtpUsername: string;
  smtpPassword: string;
  senderEmail: string;
  /** Encrypted display name, or NULL when the configuration has none. */
  senderName: string | null;
  isActive: boolean;
  lastCheckAt: Date | null;
  lastCheckOk: boolean | null;
  lastCheckError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** API-facing representation: never exposes the SMTP password. */
export type PublicSmtpConfig = Omit<SmtpConfigRecord, "smtpPassword">;

export function toPublicSmtpConfig(record: SmtpConfigRecord): PublicSmtpConfig {
  const { smtpPassword: _smtpPassword, ...config } = record;
  return config;
}

export interface ISmtpConfigRepository {
  create(userId: string, input: SmtpConfigInput): Promise<SmtpConfigRecord>;
  findByUserId(userId: string): Promise<SmtpConfigRecord[]>;
  findAll(): Promise<SmtpConfigRecord[]>;
  findById(id: string): Promise<SmtpConfigRecord | null>;
  update(id: string, input: SmtpConfigUpdateInput): Promise<SmtpConfigRecord>;
  delete(id: string): Promise<void>;
}
