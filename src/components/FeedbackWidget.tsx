"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  CheckCircle2,
  ImagePlus,
  MessageSquarePlus,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { ButtonSpinner } from "@/components/Spinner";
import { checkSafeFields } from "@/lib/moderation";
import type { FeedbackCategory } from "@/types/review";

const FEEDBACK_CATEGORIES: Array<{ value: FeedbackCategory; label: string }> = [
  { value: "general", label: "General" },
  { value: "review_quality", label: "Review quality" },
  { value: "ux", label: "UI / UX" },
  { value: "feature", label: "Feature request" },
  { value: "bug", label: "Bug report" },
];

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

export function FeedbackWidget() {
  const pathname = usePathname();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [category, setCategory] = useState<FeedbackCategory>("general");
  const [rating, setRating] = useState<number>(5);
  const [message, setMessage] = useState("");
  const [guestName, setGuestName] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);

  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  function clearAttachedImage() {
    if (imagePreviewUrl) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImageFile(null);
    setImagePreviewUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleSelectImage(file: File | null | undefined) {
    if (!file) return;
    setError(null);
    const mime = (file.type || "").toLowerCase();
    if (!ALLOWED_MIME.has(mime)) {
      setError("Please choose a PNG, JPG, WebP, or GIF image.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError("Screenshot image must be 4 MB or smaller.");
      return;
    }
    if (imagePreviewUrl) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImageFile(file);
    setImagePreviewUrl(URL.createObjectURL(file));
  }

  async function openDialog() {
    setError(null);
    setSubmitted(false);
    dialogRef.current?.showModal();
    try {
      const res = await fetch("/api/auth/session");
      if (res.ok) {
        const data = (await res.json()) as {
          user?: { email?: string; name?: string };
        };
        if (data?.user?.email) {
          setSessionEmail(data.user.email);
          if (data.user.name && !guestName) setGuestName(data.user.name);
        } else {
          setSessionEmail(null);
        }
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    const handler = () => {
      void openDialog();
    };
    window.addEventListener("sitescope:open-feedback", handler);
    return () => window.removeEventListener("sitescope:open-feedback", handler);
  }, []);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    };
  }, [imagePreviewUrl]);

  if (pathname?.startsWith("/admin")) {
    return null;
  }

  const reportSlugMatch = pathname?.match(/^\/r\/([^/?#]+)/);
  const detectedReportSlug = reportSlugMatch ? reportSlugMatch[1] : undefined;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const modCheck = checkSafeFields([
      { label: "feedback message", value: message },
      { label: "name", value: guestName },
    ]);
    if (!modCheck.safe) {
      setError(modCheck.reason || "Please remove inappropriate 18+ or profane wording.");
      return;
    }
    setSubmitting(true);
    try {
      const pageUrl =
        typeof window !== "undefined"
          ? window.location.pathname + window.location.search
          : pathname || "/";

      const fd = new FormData();
      fd.append("category", category);
      fd.append("rating", String(rating));
      fd.append("message", message);
      if (guestName.trim()) fd.append("name", guestName.trim());
      if (!sessionEmail && guestEmail.trim()) fd.append("email", guestEmail.trim());
      fd.append("pageUrl", pageUrl);
      if (detectedReportSlug) fd.append("reportSlug", detectedReportSlug);
      if (imageFile) fd.append("image", imageFile);

      const res = await fetch("/api/feedback", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not submit feedback.");
        return;
      }
      setSubmitted(true);
      setMessage("");
      clearAttachedImage();
    } catch {
      setError("Network error while sending feedback.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void openDialog()}
        aria-label="Send feedback to SiteScope team"
        className="no-print fixed bottom-4 left-4 sm:bottom-5 sm:left-5 z-40 inline-flex items-center gap-1.5 rounded-full bg-[#141b33]/92 backdrop-blur-md text-[#faf9f4] border border-[#3a4773]/80 px-3 py-1.5 sm:px-3.5 sm:py-2 text-[11px] sm:text-[12px] font-medium shadow-lg hover:bg-[#1f2a4d] hover:border-[#f5d565]/60 hover:-translate-y-0.5 transition-all cursor-pointer"
      >
        <MessageSquarePlus className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#f5d565]" aria-hidden="true" />
        <span>Feedback</span>
      </button>

      <dialog
        ref={dialogRef}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialogRef.current?.close();
        }}
        onPaste={(e) => {
          const items = Array.from(e.clipboardData?.items || []);
          const imgItem = items.find((i) => i.type.startsWith("image/"));
          if (imgItem) {
            const file = imgItem.getAsFile();
            if (file) handleSelectImage(file);
          }
        }}
        className="backdrop:bg-[#0c1021]/75 bg-transparent max-w-[540px] w-[95vw] m-auto p-0 rounded-[16px]"
      >
        <div className="bg-[#faf9f4] text-[#141b33] border border-[#cbd0de] rounded-[16px] p-4 sm:p-7 space-y-5 shadow-2xl max-h-[92vh] overflow-y-auto">
          <div className="flex items-start justify-between gap-4 border-b border-[#e5e8f1] pb-4">
            <div className="space-y-1">
              <p className="font-eyebrow text-[#394982]">USER FEEDBACK</p>
              <h2 className="font-editorial text-[26px] leading-tight text-[#141b33]">
                Tell us how SiteScope <em className="editorial-em">works for you.</em>
              </h2>
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close feedback dialog"
              className="rounded-full border border-[#cbd0de] p-1.5 text-[#4a5572] hover:text-[#141b33] hover:bg-[#eef1f8] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {submitted ? (
            <div className="rounded-[12px] border border-[#b7dccd] bg-[#e3f2ec] p-5 space-y-3 text-center">
              <CheckCircle2 className="w-8 h-8 text-[#245c4b] mx-auto" />
              <div className="font-editorial text-[22px] text-[#141b33]">
                Feedback received — thank you!
              </div>
              <p className="text-[13px] text-[#245c4b]">
                Your note has been delivered to the Admin Desk inbox and emailed to the SiteScope team.
              </p>
              <div className="pt-2 flex justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setSubmitted(false)}
                  className="rounded-full border border-[#245c4b] px-4 py-1.5 text-[12px] font-medium text-[#245c4b] hover:bg-[#d3ebe1] cursor-pointer"
                >
                  Send another
                </button>
                <button
                  type="button"
                  onClick={() => dialogRef.current?.close()}
                  className="rounded-full bg-[#141b33] text-[#f5d565] px-5 py-1.5 text-[12px] font-medium cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div
                  role="alert"
                  className="rounded-[10px] border border-[#963c29]/30 bg-[#963c29]/5 px-3.5 py-2.5 text-[13px] text-[#963c29]"
                >
                  {error}
                </div>
              )}

              {/* Star Rating */}
              <div className="space-y-1.5">
                <span className="block font-eyebrow text-[#394982]">
                  HOW WAS YOUR EXPERIENCE?
                </span>
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = star <= rating;
                    return (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setRating(star)}
                        aria-label={`Rate ${star} out of 5 stars`}
                        className="p-1 rounded-md hover:scale-110 transition-transform cursor-pointer"
                      >
                        <Star
                          className={`w-6 h-6 ${
                            active
                              ? "fill-[#f5d565] text-[#d68910]"
                              : "text-[#cbd0de]"
                          }`}
                        />
                      </button>
                    );
                  })}
                  <span className="ml-2 font-mono-meta text-[12px] text-[#4a5572]">
                    {rating}/5
                  </span>
                </div>
              </div>

              {/* Category */}
              <div className="space-y-1.5">
                <span className="block font-eyebrow text-[#394982]">CATEGORY</span>
                <div className="flex flex-wrap gap-1.5">
                  {FEEDBACK_CATEGORIES.map((c) => {
                    const active = category === c.value;
                    return (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => setCategory(c.value)}
                        className={`rounded-full px-3 py-1 text-[12px] font-medium border transition-colors cursor-pointer ${
                          active
                            ? "bg-[#141b33] text-[#f5d565] border-[#141b33]"
                            : "bg-[#fffefa] text-[#4a5572] border-[#cbd0de] hover:bg-[#eef1f8]"
                        }`}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Message */}
              <div className="space-y-1.5">
                <label
                  htmlFor="feedback-message"
                  className="block font-eyebrow text-[#394982]"
                >
                  YOUR FEEDBACK
                </label>
                <textarea
                  id="feedback-message"
                  required
                  minLength={4}
                  maxLength={2000}
                  rows={3}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Share what worked well, any review issue you spotted, or a feature you want next..."
                  className="w-full rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2.5 text-[14px] text-[#141b33] placeholder:text-[#8690a9]"
                />
              </div>

              {/* Screenshot / Image Attachment */}
              <div className="space-y-1.5">
                <span className="block font-eyebrow text-[#394982]">
                  ATTACH SCREENSHOT / IMAGE (OPTIONAL)
                </span>
                {imagePreviewUrl && imageFile ? (
                  <div className="rounded-[12px] border border-[#cbd0de] bg-[#fffefa] p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={imagePreviewUrl}
                        alt="Attached feedback preview"
                        className="w-16 h-12 object-cover rounded-[8px] border border-[#d4d8e4] shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-mono-meta text-[12px] text-[#141b33] truncate">
                          {imageFile.name || "screenshot.png"}
                        </div>
                        <div className="font-mono-meta text-[10px] text-[#4a5572]">
                          {Math.max(1, Math.round(imageFile.size / 1024))} KB
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={clearAttachedImage}
                      className="inline-flex items-center gap-1 rounded-full border border-[#e6beb7] px-2.5 py-1 text-[11px] text-[#963c29] hover:bg-[#fbe9e6] cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Remove</span>
                    </button>
                  </div>
                ) : (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOver(false);
                      handleSelectImage(e.dataTransfer.files?.[0]);
                    }}
                    className={`rounded-[12px] border border-dashed px-4 py-3 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                      dragOver
                        ? "border-[#141b33] bg-[#eef1f8]"
                        : "border-[#cbd0de] bg-[#fffefa]"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 text-[12px] text-[#4a5572]">
                      <ImagePlus className="w-4 h-4 text-[#394982] shrink-0" />
                      <span>Drop, paste (Ctrl+V), or upload PNG/JPG/WebP (max 4 MB)</span>
                    </div>
                    <label className="rounded-full border border-[#141b33] bg-[#eef1f8] px-3 py-1 text-[12px] font-medium text-[#141b33] hover:bg-[#dfe6f5] cursor-pointer">
                      <span>Choose image</span>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={(e) => handleSelectImage(e.target.files?.[0])}
                        className="sr-only"
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Identity */}
              {sessionEmail ? (
                <div className="rounded-[10px] border border-[#d4d8e4] bg-[#eef1f8] px-3.5 py-2 font-mono-meta text-[11px] text-[#394982] flex items-center justify-between gap-2">
                  <span>Signed in as {sessionEmail}</span>
                  {detectedReportSlug && (
                    <span className="truncate max-w-[180px]">
                      /r/{detectedReportSlug}
                    </span>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    maxLength={80}
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="Your name (optional)"
                    className="rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2 text-[13px] text-[#141b33]"
                  />
                  <input
                    type="email"
                    value={guestEmail}
                    onChange={(e) => setGuestEmail(e.target.value)}
                    placeholder="Email for reply (optional)"
                    className="rounded-[10px] border border-[#cbd0de] bg-[#fffefa] px-3.5 py-2 text-[13px] text-[#141b33]"
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#e5e8f1]">
                <span className="font-mono-meta text-[11px] text-[#4a5572]">
                  Delivered to Admin Desk
                </span>
                <button
                  type="submit"
                  disabled={submitting || message.trim().length < 4}
                  className="btn-interactive inline-flex items-center gap-2 rounded-full bg-[#141b33] text-[#f5d565] px-5 py-2.5 text-[13px] font-medium hover:bg-[#1f2a4d] cursor-pointer disabled:opacity-50"
                >
                  {submitting && <ButtonSpinner className="w-3.5 h-3.5" />}
                  <span>{submitting ? "Sending..." : "Send feedback →"}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </dialog>
    </>
  );
}
