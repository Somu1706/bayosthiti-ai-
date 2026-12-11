"use client";
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export function AdminChart({ data }: { data: { label: string; visitors: number; pageViews: number; clicks: number }[] }) {
  return (
    <div className="h-56">
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
          <CartesianGrid stroke="#1f1f22" vertical={false} />
          <XAxis dataKey="label" stroke="#6b7280" fontSize={11} interval="preserveStartEnd" minTickGap={24} />
          <YAxis stroke="#6b7280" fontSize={11} allowDecimals={false} />
          <Tooltip contentStyle={{ background: "#111113", border: "1px solid #1f1f22", fontSize: 12 }} labelStyle={{ color: "#c8c8cf" }} />
          <Legend wrapperStyle={{ fontSize: 11, color: "#9a9aa5" }} />
          <Area type="monotone" dataKey="pageViews" name="Page views" stroke="#3f3f46" fill="#3f3f46" fillOpacity={0.25} strokeWidth={1.5} isAnimationActive={false} />
          <Area type="monotone" dataKey="visitors" name="Unique visitors" stroke="#10b981" fill="#10b981" fillOpacity={0.15} strokeWidth={2} isAnimationActive={false} />
          <Area type="monotone" dataKey="clicks" name="Clicks" stroke="#38bdf8" fill="none" strokeWidth={1.5} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
