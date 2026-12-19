import {
  BadgeCheck,
  Banknote,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  Calculator,
  CalendarCheck,
  CalendarClock,
  CalendarRange,
  ClipboardCheck,
  ClockAlert,
  FileSignature,
  House,
  Inbox,
  LayoutDashboard,
  Library,
  MailX,
  MapPin,
  MessageSquareText,
  Percent,
  Plus,
  Receipt,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Timer,
  UserCog,
  UserRound,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Only owners and managers use it, so supervisors' menus leave it out. */
  managersOnly?: true;
};

export type NavGroup = { label?: string; items: NavItem[] };

/**
 * Worker app. On phones the tabs sit at the bottom (thumb reach) and the
 * rest in a row under the header; on wider screens all of them are in the
 * sidebar. Nothing is hidden behind a menu button.
 */
export const workerTabs: NavItem[] = [
  {
    href: "/worker",
    label: "Home",
    icon: House,
  },
  {
    href: "/worker/shifts",
    label: "Find shifts",
    icon: Search,
  },
  {
    href: "/worker/my-shifts",
    label: "My shifts",
    icon: CalendarCheck,
  },
  {
    href: "/worker/timesheets",
    label: "Timesheets",
    icon: Timer,
  },
  {
    href: "/worker/profile",
    label: "Profile",
    icon: UserRound,
  },
];

export const workerMore: NavItem[] = [
  {
    href: "/worker/availability",
    label: "Availability",
    icon: CalendarClock,
  },
  {
    href: "/worker/notifications",
    label: "Notifications",
    icon: Bell,
  },
  {
    href: "/worker/settings",
    label: "Settings",
    icon: Settings,
  },
];

export const businessPostWork: NavItem = {
  href: "/business/post",
  label: "Post work",
  icon: Plus,
  managersOnly: true,
};

export const businessNav: NavGroup[] = [
  {
    items: [
      {
        href: "/business",
        label: "Dashboard",
        icon: LayoutDashboard,
      },
      {
        href: "/business/jobs",
        label: "Jobs",
        icon: Briefcase,
      },
      {
        href: "/business/timesheets",
        label: "Timesheets",
        icon: ClipboardCheck,
      },
      {
        href: "/business/workers",
        label: "Workers",
        icon: Users,
        managersOnly: true,
      },
    ],
  },
  {
    label: "Account",
    items: [
      {
        href: "/business/sites",
        label: "Sites",
        icon: MapPin,
      },
      {
        href: "/business/team",
        label: "Team",
        icon: UsersRound,
      },
      {
        href: "/business/invoices",
        label: "Invoices",
        icon: Receipt,
        managersOnly: true,
      },
      {
        href: "/business/settings",
        label: "Settings",
        icon: Settings,
      },
    ],
  },
];

export const adminNav: NavGroup[] = [
  {
    items: [
      {
        href: "/admin",
        label: "Dashboard",
        icon: LayoutDashboard,
      },
    ],
  },
  {
    label: "People",
    items: [
      {
        href: "/admin/verification",
        label: "Verification",
        icon: ShieldCheck,
      },
      {
        href: "/admin/workers",
        label: "Workers",
        icon: Users,
      },
      {
        href: "/admin/businesses",
        label: "Businesses",
        icon: Building2,
      },
    ],
  },
  {
    label: "Work",
    items: [
      {
        href: "/admin/shifts",
        label: "Shift board",
        icon: CalendarRange,
      },
      {
        href: "/admin/queues",
        label: "Queues",
        icon: Inbox,
      },
      {
        href: "/admin/hours",
        label: "Hours to check",
        icon: ClockAlert,
      },
      {
        href: "/admin/messages",
        label: "Unsent messages",
        icon: MailX,
      },
    ],
  },
  {
    label: "Money",
    items: [
      {
        href: "/admin/pay-runs",
        label: "Pay runs",
        icon: Banknote,
      },
      {
        href: "/admin/invoices",
        label: "Invoices",
        icon: Receipt,
      },
      {
        href: "/admin/sales",
        label: "Sales and GST",
        icon: Calculator,
      },
    ],
  },
  {
    label: "Setup",
    items: [
      {
        href: "/admin/catalogues",
        label: "Catalogues",
        icon: Library,
      },
      {
        href: "/admin/rates",
        label: "Rates",
        icon: Percent,
      },
      {
        href: "/admin/settings",
        label: "Settings",
        icon: SlidersHorizontal,
      },
      {
        href: "/admin/agreements",
        label: "Agreements",
        icon: FileSignature,
      },
      {
        href: "/admin/licences",
        label: "Licences",
        icon: BadgeCheck,
      },
      {
        href: "/admin/team",
        label: "Admin team",
        icon: UserCog,
      },
      {
        href: "/admin/templates",
        label: "Message templates",
        icon: MessageSquareText,
      },
    ],
  },
  {
    label: "Insight",
    items: [
      {
        href: "/admin/reports",
        label: "Reports",
        icon: BarChart3,
      },
      {
        href: "/admin/audit",
        label: "Audit log",
        icon: ScrollText,
      },
    ],
  },
];

/** True when `pathname` is this item's page or one of its sub-pages. */
export function isActivePath(
  pathname: string,
  href: string,
  exact: boolean,
): boolean {
  if (exact) return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}
