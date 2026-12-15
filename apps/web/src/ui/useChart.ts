import { useLayoutEffect, useRef, useState } from 'react';
import type { ECharts, EChartsCoreOption } from 'echarts/core';

export function useChart(options: EChartsCoreOption, enabled = true) {
  const element = useRef<HTMLDivElement>(null);
  const instance = useRef<ECharts>(undefined);
  const latest = useRef(options);
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    latest.current = options;
    instance.current?.setOption(options, true);
  }, [options]);

  useLayoutEffect(() => {
    const container = element.current;
    if (!enabled || !container) return;
    let disposed = false;
    let observer: ResizeObserver | undefined;
    setFailed(false);
    void import('./chartEngine').then(({ init }) => {
      if (disposed) return;
      const chart = init(container);
      instance.current = chart;
      chart.setOption(latest.current, true);
      observer = new ResizeObserver(() => {
        if (!disposed && container.clientWidth && container.clientHeight) chart.resize();
      });
      observer.observe(container);
    }).catch(() => {
      if (!disposed) setFailed(true);
    });
    return () => {
      disposed = true;
      observer?.disconnect();
      instance.current?.dispose();
      instance.current = undefined;
    };
  }, [enabled]);

  return { element, failed };
}
