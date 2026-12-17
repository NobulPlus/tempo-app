"use client";

export function ReportPrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="btn-t btn-primary-t !px-4 !py-2 !text-[13px]">
      Download / print report
    </button>
  );
}
