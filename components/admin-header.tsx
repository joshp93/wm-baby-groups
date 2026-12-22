import Link from "next/link";
import type { ReactNode } from "react";

/** Admin screens that share the header. */
export type AdminView = "queue" | "sources" | "new" | "runs";

const SECTIONS: Array<{ view: AdminView; href: string; label: string }> = [
  { view: "queue", href: "/admin", label: "Listings" },
  { view: "sources", href: "/admin/sources", label: "Sources" },
  { view: "runs", href: "/admin/runs", label: "Runs" },
];

interface AdminHeaderProps {
  /** The screen being rendered; its own link is left out of the nav. */
  view: AdminView;
  title: string;
  email: string;
  onSignOut: () => void;
  /** Page-specific controls, shown beside the title. */
  children?: ReactNode;
}

/**
 * Shared header for the admin screens.
 *
 * The current screen is named in the title and omitted from the links, so the
 * nav never points at the page you are already on.
 *
 * @param props View, title, signed-in email, sign-out handler and extra controls.
 * @returns The header bar.
 */
export function AdminHeader({
  view,
  title,
  email,
  onSignOut,
  children,
}: AdminHeaderProps) {
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-stone-200 px-4 py-2.5">
      <h1 className="text-sm font-semibold text-stone-900">{title}</h1>
      {children}

      <nav className="ml-auto flex items-center gap-3 text-xs text-stone-500">
        {SECTIONS.filter((section) => section.view !== view).map((section) => (
          <Link key={section.view} href={section.href} className="underline">
            {section.label}
          </Link>
        ))}
        <Link href="/" className="underline">
          View site
        </Link>
        <span>{email}</span>
        <button type="button" onClick={onSignOut} className="underline">
          Sign out
        </button>
      </nav>
    </header>
  );
}
