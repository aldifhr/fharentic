import { Bug, Globe, Layers, Monitor, ShieldAlert, Smartphone, Zap } from "lucide-react";

export const PLATFORMS = [
  { name: "Web", icon: Globe },
  { name: "iOS", icon: Smartphone },
  { name: "Android", icon: Smartphone },
  { name: "macOS", icon: Monitor },
] as const;

export const SUGGESTIONS = [
  {
    icon: Bug,
    title: "Exploratory checkout sweep",
    desc: "Cart, discount, payment, receipt, refund",
    prompt:
      "Explore the checkout flow: add items, apply a discount voucher twice, pay, check the receipt, then refund one item.",
  },
  {
    icon: ShieldAlert,
    title: "Auth hardening pass",
    desc: "Login, lockout, password reset, session expiry",
    prompt:
      "Test sign-in with wrong passwords until lockout, then the password reset flow and whether old sessions survive a password change.",
  },
  {
    icon: Layers,
    title: "Forms and empty states",
    desc: "Invalid input, empty lists, keyboard-only",
    prompt:
      "Sweep every form with empty and malformed input, check empty states, and complete the main form keyboard-only.",
  },
  {
    icon: Zap,
    title: "Regression smoke",
    desc: "The five flows that must never break",
    prompt:
      "Run a regression smoke over login, search, create, edit, and delete on the main entity.",
  },
];
