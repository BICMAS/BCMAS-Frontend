"use client";

import { useRouter } from "next/navigation";
import { UsersIcon } from "lucide-react";

import { allUsers } from "@/config/mock-users";
import { fetchLiveSession, liveAuthEnabled } from "@/features/authentication/services/live-auth";
import { getNavigationConfig } from "@/config/navigation";
import { tenantForOrganisation } from "@/features/platform/services/mock-platform";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useSessionStore } from "@/stores/session-store";
import { cn } from "@/lib/utils";

type DevRoleSwitcherProps = {
  className?: string;
  collapsed?: boolean;
};

/** Opens a portal's home page, as its navigation defines it. */
const homeFor = (portal: Parameters<typeof getNavigationConfig>[0], organisationId: string) =>
  getNavigationConfig(portal, tenantForOrganisation(organisationId)?.entitlements).defaultHref;

/**
 * Development persona switcher, for the sample personas. Works while signed in through BCMS too: the
 * persona stays until "Back to my account". Turn it off with NEXT_PUBLIC_DEV_ROLE_SWITCHER=false.
 */
export function DevRoleSwitcher({
  className,
  collapsed = false,
}: DevRoleSwitcherProps) {
  const router = useRouter();
  const user = useSessionStore((s) => s.user);
  const setUserId = useSessionStore((s) => s.setUserId);
  const devPersona = useSessionStore((s) => s.devPersona);
  const setLiveUser = useSessionStore((s) => s.setLiveUser);

  if (process.env.NEXT_PUBLIC_DEV_ROLE_SWITCHER === "false") return null;

  /** Ends the persona: the person signed in through BCMS, on their own home page. */
  async function backToMyAccount() {
    const session = await fetchLiveSession();
    if (session.status === "signed-in") {
      setLiveUser(session.user);
      router.push(homeFor(session.user.portal, session.user.organisationId));
    } else {
      router.push("/login");
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="secondary"
            size={collapsed ? "icon-sm" : "sm"}
            className={cn("w-full", collapsed && "w-8", className)}
            aria-label="Switch development persona"
          />
        }
      >
        <UsersIcon className="size-3.5" aria-hidden />
        {!collapsed ? <span className="truncate">Dev role</span> : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-64">
        <DropdownMenuLabel>Development personas</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {liveAuthEnabled() && devPersona ? (
          <>
            <DropdownMenuItem onClick={() => void backToMyAccount()} className="font-semibold">
              Back to my account
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        {allUsers().map((persona) => (
          <DropdownMenuItem
            key={persona.id}
            onClick={() => {
              setUserId(persona.id);
              router.push(homeFor(persona.portal, persona.organisationId));
            }}
            className="flex flex-col items-start gap-0.5"
          >
            <span className="font-semibold">
              {persona.name}
              {persona.id === user.id ? " · current" : ""}
            </span>
            <span className="text-xs text-muted-foreground">
              {persona.roleLabel}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
