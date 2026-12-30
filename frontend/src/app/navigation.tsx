// The four signed-in destinations, in the order the TabBar and SideNav show them (S10 R13.7).
import { Bell, CircleUser, House, Inbox } from "lucide-react";
import type { NavItem } from "../ui/navItem";

export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/home", label: "Home", icon: <House className="size-full" /> },
  { href: "/alerts", label: "Alerts", icon: <Bell className="size-full" /> },
  { href: "/history", label: "History", icon: <Inbox className="size-full" /> },
  { href: "/account", label: "Account", icon: <CircleUser className="size-full" /> },
];
