import { ScopeLoader } from "@/components/Spinner";

export default function GlobalLoading() {
  return (
    <div className="min-h-screen bg-[#faf9f4] text-[#141b33] flex flex-col">
      <div className="h-[3px] w-full bg-[#e8ecf5] overflow-hidden">
        <div className="h-full w-1/3 bg-[#141b33] animate-progress-sweep" />
      </div>
      <div className="flex-1 flex items-center justify-center px-6">
        <ScopeLoader label="Loading dual-lens workspace…" />
      </div>
    </div>
  );
}
