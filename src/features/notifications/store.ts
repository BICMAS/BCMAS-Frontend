"use client";

import { toast } from "sonner";
import { create } from "zustand";

import { mockNotifications } from "@/features/notifications/data/mock-notifications";
import {
  NOTIFICATION_PAGE_SIZE,
  toAppNotification,
  type BcmsNotification,
  type BcmsNotificationPage,
} from "@/features/notifications/services/live-notifications";
import type { AppNotification } from "@/features/notifications/types";
import { bcmsGet, bcmsSend, query } from "@/lib/bcms-client";
import type { UserPortal } from "@/types";

type LiveStatus = "loading" | "ready" | "error";

type NotificationsState = {
  items: AppNotification[];
  /** Set while the signed-in person's notifications come from BCMS; null for the sample ones. */
  live: { status: LiveStatus; error: string | null; unread: number } | null;
  markRead: (id: string) => void;
  markAllRead: () => void;
  dismiss: (id: string) => void;
  unreadCount: () => number;
  /** Loads (or reloads) the signed-in person's notifications from BCMS. */
  loadLive: (portal: UserPortal) => Promise<void>;
  /** Back to the sample notifications, e.g. after signing out or picking a sample persona. */
  showSample: () => void;
};

let loading: Promise<void> | null = null;

export const useNotificationsStore = create<NotificationsState>((set, get) => ({
  items: mockNotifications,
  live: null,
  markRead: (id) => {
    const live = get().live;
    const before = get().items.find((item) => item.id === id);
    if (!before || before.read) return;
    set((state) => ({
      items: state.items.map((item) => (item.id === id ? { ...item, read: true } : item)),
      live: state.live ? { ...state.live, unread: Math.max(0, state.live.unread - 1) } : null,
    }));
    if (!live) return;
    void bcmsSend<{ notification: BcmsNotification }>("POST", `/notifications/${encodeURIComponent(id)}/read`).then((reply) => {
      if (reply.ok) return;
      set((state) => ({
        items: state.items.map((item) => (item.id === id ? { ...item, read: false } : item)),
        live: state.live ? { ...state.live, unread: state.live.unread + 1 } : null,
      }));
      toast.error(reply.message);
    });
  },
  markAllRead: () => {
    const { live, items } = get();
    set((state) => ({
      items: state.items.map((item) => ({ ...item, read: true })),
      live: state.live ? { ...state.live, unread: 0 } : null,
    }));
    if (!live) return;
    void bcmsSend<{ updated: number }>("POST", "/notifications/read-all").then((reply) => {
      if (reply.ok) return;
      set((state) => ({ items, live: state.live ? { ...state.live, unread: live.unread } : null }));
      toast.error(reply.message);
    });
  },
  dismiss: (id) => {
    const { live, items } = get();
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return;
    const gone = items[index]!;
    set((state) => ({
      items: state.items.filter((item) => item.id !== id),
      live: state.live && !gone.read ? { ...state.live, unread: Math.max(0, state.live.unread - 1) } : state.live,
    }));
    if (!live) return;
    // Already gone in BCMS (404) counts as dismissed; otherwise put it back where it was.
    void bcmsSend<null>("DELETE", `/notifications/${encodeURIComponent(id)}`).then((reply) => {
      if (reply.ok || reply.status === 404) return;
      set((state) => {
        const restored = [...state.items];
        restored.splice(Math.min(index, restored.length), 0, gone);
        return { items: restored, live: state.live && !gone.read ? { ...state.live, unread: state.live.unread + 1 } : state.live };
      });
      toast.error(reply.message);
    });
  },
  unreadCount: () => {
    const { live, items } = get();
    return live ? live.unread : items.filter((item) => !item.read).length;
  },
  loadLive: (portal) => {
    if (loading) return loading;
    if (!get().live) set({ items: [], live: { status: "loading", error: null, unread: 0 } });
    loading = bcmsGet<BcmsNotificationPage>(`/notifications${query({ limit: NOTIFICATION_PAGE_SIZE })}`)
      .then((reply) => {
        if (!get().live) return; // switched back to the sample notifications meanwhile
        if (!reply.ok) {
          set((state) => ({ live: { status: "error", error: reply.message, unread: state.live?.unread ?? 0 } }));
          return;
        }
        const now = new Date();
        set({
          items: reply.data.notifications.map((n) => toAppNotification(n, portal, now)),
          live: { status: "ready", error: null, unread: reply.data.unreadCount },
        });
      })
      .finally(() => {
        loading = null;
      });
    return loading;
  },
  showSample: () => {
    if (get().live) set({ items: mockNotifications, live: null });
  },
}));
