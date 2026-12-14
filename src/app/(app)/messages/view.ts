/** The shapes the Messages screens pass from server to browser (types only; no server code). */
import type { ChannelInfo, ChatMessage, InboxRow, MessageContact } from "@/db/message-queries";
import type { ChatTarget } from "./target";

export type OpenView =
  | { kind: "dm"; target: ChatTarget; contact: MessageContact; canReply: boolean; messages: ChatMessage[]; meta: string; pinned: boolean }
  | {
      kind: "thread";
      target: ChatTarget;
      thread: { id: string; title: string; createdAt: string; startedBy: string; parentMessageId: string | null; channel: ChannelInfo };
      messages: ChatMessage[];
      audience: MessageContact[];
      /** How far each other reader has read this thread (for "Read by …"). */
      reads: { userId: string; name: string; at: string }[];
      meta: string;
      pinned: boolean;
    }
  | null;

export interface Inbox {
  meId: string;
  now: number;
  rows: InboxRow[];
  pins: InboxRow[];
  unread: number;
  /** The server transcribes speech (Deepgram is configured); otherwise the browser does, on the device where it can. */
  serverVoice: boolean;
  /** Messages can be translated (the agency's cloud translation is set up). */
  canTranslate: boolean;
  canSchedule: boolean;
  canSwap: boolean;
}
