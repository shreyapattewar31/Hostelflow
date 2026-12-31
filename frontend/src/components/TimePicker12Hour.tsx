"use client";

export function TimePicker12Hour({
  value,
  onChange,
  className = "",
}: {
  value: string; // 24-hour "HH:mm"
  onChange: (next24h: string) => void;
  className?: string;
}) {
  const parts = (value || "22:30").split(":");
  const h24 = Math.min(23, Math.max(0, Number.parseInt(parts[0] || "22", 10) || 0));
  const min = Math.min(59, Math.max(0, Number.parseInt(parts[1] || "0", 10) || 0));

  const period: "AM" | "PM" = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;

  const emit = (nextH12: number, nextMin: number, nextPeriod: "AM" | "PM") => {
    let outH24 = nextH12 % 12;
    if (nextPeriod === "PM") outH24 += 12;
    onChange(`${String(outH24).padStart(2, "0")}:${String(nextMin).padStart(2, "0")}`);
  };

  const hours = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const minutes = Array.from({ length: 60 }, (_, i) => i);

  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      <select
        aria-label="Hour"
        className="flex-1 min-w-[58px] px-2 py-2 border border-slate-300 rounded-lg text-sm bg-white"
        value={h12}
        onChange={(e) => emit(Number(e.target.value), min, period)}
      >
        {hours.map((h) => (
          <option key={h} value={h}>
            {String(h).padStart(2, "0")}
          </option>
        ))}
      </select>
      <span className="text-slate-400 font-semibold">:</span>
      <select
        aria-label="Minute"
        className="flex-1 min-w-[58px] px-2 py-2 border border-slate-300 rounded-lg text-sm bg-white"
        value={min}
        onChange={(e) => emit(h12, Number(e.target.value), period)}
      >
        {minutes.map((m) => (
          <option key={m} value={m}>
            {String(m).padStart(2, "0")}
          </option>
        ))}
      </select>
      <select
        aria-label="AM or PM"
        className="min-w-[66px] px-2 py-2 border border-slate-300 rounded-lg text-sm font-medium bg-white"
        value={period}
        onChange={(e) => emit(h12, min, e.target.value as "AM" | "PM")}
      >
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </div>
  );
}
