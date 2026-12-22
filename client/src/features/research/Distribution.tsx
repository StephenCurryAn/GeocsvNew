import { useEffect, useRef } from 'react';
import { init, use as registerCharts } from 'echarts/core';
import { BarChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { fields, type Metric, type Unit } from './pivot';
registerCharts([BarChart, GridComponent, TooltipComponent, SVGRenderer]);

export function Distribution({ units, focus, metric }: { units: Unit[]; focus: Unit; metric: Metric }) {
  const host = useRef<HTMLDivElement>(null);
  const values = units.map((u) => u[metric]).filter(Number.isFinite);
  const low = Math.min(...values),
    high = Math.max(...values);
  const lower = values.filter((v) => v < focus[metric]).length;
  const count = 24;
  useEffect(() => {
    if (!host.current) return;
    const chart = init(host.current, undefined, {
      renderer: 'svg',
      width: host.current.clientWidth || 280,
      height: host.current.clientHeight || 60,
    });
    const bin = (v: number) => Math.min(count - 1, Math.floor((count * (v - low)) / (high - low || 1)));
    const groups = Array.from({ length: count }, () => 0);
    for (const u of units) if (Number.isFinite(u[metric])) groups[bin(u[metric])]++;
    const style = getComputedStyle(host.current);
    const interval = (i: number) => (low + ((high - low) * i) / count).toFixed(2);
    chart.setOption({
      animation: false,
      grid: { left: 0, top: 3, right: 0, bottom: 0 },
      xAxis: {
        type: 'category',
        show: false,
        data: groups.map((_, i) => interval(i) + ' – ' + interval(i + 1)),
      },
      yAxis: { type: 'value', show: false },
      tooltip: { trigger: 'item', confine: true, formatter: '{b} · {c} 个街镇', textStyle: { fontSize: 11 } },
      series: [
        {
          type: 'bar',
          barWidth: '83%',
          barMinHeight: 1,
          data: groups.map((v, i) => ({
            value: v,
            itemStyle: {
              borderRadius: [2, 2, 0, 0],
              color: style.getPropertyValue(i === bin(focus[metric]) ? '--accent' : '--hist').trim(),
            },
          })),
        },
      ],
    });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [focus, metric, units, low, high]);
  return (
    <div className="rs-distribution">
      <div className="rs-row">
        <span>全市分布 · {fields[metric][1]}</span>
        <span>
          {focus.name}高于 {lower} 个街镇
        </span>
      </div>
      <div ref={host} className="rs-hist" aria-label="全市街镇分布，深色柱为当前街镇所在区间" />
      <div className="rs-ticks">
        <small>{low.toFixed(2)}</small>
        <small>{high.toFixed(2)}</small>
      </div>
    </div>
  );
}
