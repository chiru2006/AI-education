"use client";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export default function TopicChart({ data }: { data: { topic: string; accuracy: number }[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 20, right: 20 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" domain={[0, 100]} unit="%" />
          <YAxis type="category" dataKey="topic" width={110} />
          <Tooltip formatter={(v) => `${v}%`} />
          <Bar dataKey="accuracy" radius={[0, 6, 6, 0]}>
            {data.map((d) => (
              <Cell key={d.topic} fill={d.accuracy < 60 ? "#ef4444" : "#10b981"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
