"use client";
// The Study Companion is now part of the Practice page ("Ask my notes" tab). Old links land there.
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function Companion() {
  const router = useRouter();
  useEffect(() => { router.replace("/student/practice"); }, [router]);
  return <p className="text-sm text-slate-500">Opening Practice & Companion…</p>;
}
