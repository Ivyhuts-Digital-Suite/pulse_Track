import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { axiosClient } from "../../api/axiosClient";
import type { ChatMessage } from "../../types";
import { useAuth } from "../../context/AuthContext";
import { roleLabels } from "../../data/roles";


function getUserId(value: ChatMessage["senderId"] | ChatMessage["readReceipts"][number]): string {
  return typeof value === "string" ? value : value._id;
}

export function CaseChatbox({ caseId }: { caseId: string }) {
  const { user } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollSnapshotRef = useRef<{ follow: boolean; scrollTop: number } | null>(null);
  const fetchingRef = useRef(false);
  const viewedCaseRef = useRef("");

  const updateMessages = useCallback((nextMessages: ChatMessage[]) => {
    const list = listRef.current;
    scrollSnapshotRef.current = list
      ? {
          follow: list.scrollHeight - list.scrollTop - list.clientHeight < 48,
          scrollTop: list.scrollTop,
        }
      : { follow: true, scrollTop: 0 };
    setMessages(nextMessages);
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    try {
      const { data } = await axiosClient.get<ChatMessage[]>(`/chat/${caseId}`);
      const isVisible = document.visibilityState === "visible";
      const hasUnreadIncoming = data.some((message) =>
        getUserId(message.senderId) !== user?.id &&
        !message.readReceipts.some((reader) => getUserId(reader) === user?.id),
      );
      const shouldMarkRead = isVisible && (
        viewedCaseRef.current !== caseId || hasUnreadIncoming
      );

      if (shouldMarkRead) {
        await axiosClient.post(`/chat/${caseId}/read`);
        viewedCaseRef.current = caseId;
        const refreshed = await axiosClient.get<ChatMessage[]>(`/chat/${caseId}`);
        updateMessages(refreshed.data);
      } else {
        updateMessages(data);
      }
      setError("");
    } catch {
      setError("Unable to load or refresh case messages.");
    } finally {
      fetchingRef.current = false;
    }
  }, [caseId, updateMessages, user?.id]);

  useLayoutEffect(() => {
    const list = listRef.current;
    const snapshot = scrollSnapshotRef.current;
    if (!list || !snapshot) return;
    list.scrollTop = snapshot.follow ? list.scrollHeight : snapshot.scrollTop;
    scrollSnapshotRef.current = null;
  }, [messages]);

  useEffect(() => {
    void refresh();
    // No polling while the tab is hidden; becoming visible again refreshes at once.
    const timer = window.setInterval(() => document.visibilityState === "visible" && void refresh(), 4000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refresh]);

  async function send(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!body.trim() || sending) return;
    setSending(true);
    setError("");
    try {
      await axiosClient.post(`/chat/${caseId}`, { body });
      setBody("");
      await refresh();
    } catch {
      setError("Unable to send message.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      <h2 className="font-semibold">Case chat</h2>
      <div ref={listRef} className="my-4 max-h-64 space-y-3 overflow-y-auto">
        {messages.length === 0 && <p className="text-sm text-muted">No messages yet.</p>}
        {messages.map((message) => {
          const sender = typeof message.senderId === "string" ? undefined : message.senderId;
          const readerRoles = [...new Set(
            message.readReceipts
              .filter((reader) => getUserId(reader) !== getUserId(message.senderId))
              .flatMap((reader) => typeof reader === "string" ? [] : [roleLabels[reader.role]]),
          )];

          return (
            <div key={message._id} className="rounded-lg bg-surface-2 p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-muted">{sender?.name ?? "Team member"}</span>
                {sender && <span className="rounded-full bg-surface-3 px-2 py-0.5 font-medium text-ink">{roleLabels[sender.role]}</span>}
                <span className="text-muted">{new Date(message.createdAt).toLocaleString()}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink">{message.body}</p>
              {getUserId(message.senderId) === user?.id && readerRoles.length > 0 && (
                <p className="mt-2 text-xs font-medium text-ink">Seen by {readerRoles.join(", ")}</p>
              )}
            </div>
          );
        })}
      </div>
      {error && <p role="alert" className="mb-2 text-sm text-red-600">{error}</p>}
      <form onSubmit={(event) => void send(event)} className="flex gap-2">
        <input value={body} onChange={(event) => setBody(event.target.value)} maxLength={5000} placeholder={`Message as ${user?.name ?? "team member"}`} className="min-w-0 flex-1 rounded-lg border border-line px-3 py-2 text-sm" />
        <button disabled={sending} className="rounded-lg bg-gold px-4 text-sm font-medium text-on-gold disabled:bg-surface-4 disabled:text-muted">{sending ? "Sending Message…" : "Send Message"}</button>
      </form>
    </section>
  );
}
