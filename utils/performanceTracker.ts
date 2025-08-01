import { PerformanceMetrics, Logger } from '@/types';

class PerformanceTracker {
  private metrics: PerformanceMetrics[] = [];
  private startTimes: Map<string, number> = new Map();
  private logger: Logger;

  constructor(enableLogging = true) {
    this.logger = {
      info: enableLogging ? console.info : () => {},
      warn: enableLogging ? console.warn : () => {},
      error: enableLogging ? console.error : () => {},
      debug: enableLogging ? console.debug : () => {},
    };
  }

  startTimer(label: string): void {
    this.startTimes.set(label, performance.now());
    this.logger.debug(`Started timer: ${label}`);
  }

  endTimer(label: string): number {
    const startTime = this.startTimes.get(label);
    if (!startTime) {
      this.logger.warn(`Timer ${label} was not started`);
      return 0;
    }

    const duration = performance.now() - startTime;
    this.startTimes.delete(label);
    this.logger.debug(`Ended timer: ${label} - ${duration.toFixed(2)}ms`);
    return duration;
  }

  recordMetrics(metrics: Partial<PerformanceMetrics>): void {
    const fullMetrics: PerformanceMetrics = {
      sttLatency: metrics.sttLatency || 0,
      apiCallLatency: metrics.apiCallLatency || 0,
      ttsLatency: metrics.ttsLatency || 0,
      totalLatency: metrics.totalLatency || 0,
      timestamp: Date.now(),
    };

    // Calculate total latency if not provided
    if (!metrics.totalLatency) {
      fullMetrics.totalLatency = fullMetrics.sttLatency + fullMetrics.apiCallLatency + fullMetrics.ttsLatency;
    }

    this.metrics.push(fullMetrics);
    
    // Keep only last 100 metrics to prevent memory issues
    if (this.metrics.length > 100) {
      this.metrics = this.metrics.slice(-100);
    }

    this.logger.info('Performance metrics recorded:', fullMetrics);
  }

  getAverageMetrics(lastN = 10): PerformanceMetrics | null {
    if (this.metrics.length === 0) return null;

    const recentMetrics = this.metrics.slice(-lastN);
    const averages = recentMetrics.reduce(
      (acc, metric) => ({
        sttLatency: acc.sttLatency + metric.sttLatency,
        apiCallLatency: acc.apiCallLatency + metric.apiCallLatency,
        ttsLatency: acc.ttsLatency + metric.ttsLatency,
        totalLatency: acc.totalLatency + metric.totalLatency,
        timestamp: Math.max(acc.timestamp, metric.timestamp),
      }),
      { sttLatency: 0, apiCallLatency: 0, ttsLatency: 0, totalLatency: 0, timestamp: 0 }
    );

    const count = recentMetrics.length;
    return {
      sttLatency: averages.sttLatency / count,
      apiCallLatency: averages.apiCallLatency / count,
      ttsLatency: averages.ttsLatency / count,
      totalLatency: averages.totalLatency / count,
      timestamp: averages.timestamp,
    };
  }

  getLatestMetrics(): PerformanceMetrics | null {
    return this.metrics.length > 0 ? this.metrics[this.metrics.length - 1] : null;
  }

  getAllMetrics(): PerformanceMetrics[] {
    return [...this.metrics];
  }

  clearMetrics(): void {
    this.metrics = [];
    this.startTimes.clear();
    this.logger.info('Performance metrics cleared');
  }

  // Performance analysis methods
  analyzePerformance(): {
    averageTotal: number;
    bottleneck: 'stt' | 'api' | 'tts' | 'none';
    trend: 'improving' | 'degrading' | 'stable';
    recommendations: string[];
  } {
    if (this.metrics.length < 3) {
      return {
        averageTotal: 0,
        bottleneck: 'none',
        trend: 'stable',
        recommendations: ['Collect more performance data for analysis'],
      };
    }

    const recent = this.getAverageMetrics(5);
    if (!recent) {
      return {
        averageTotal: 0,
        bottleneck: 'none',
        trend: 'stable',
        recommendations: ['No metrics available'],
      };
    }

    // Identify bottleneck
    let bottleneck: 'stt' | 'api' | 'tts' | 'none' = 'none';
    const maxLatency = Math.max(recent.sttLatency, recent.apiCallLatency, recent.ttsLatency);
    
    if (recent.sttLatency === maxLatency && recent.sttLatency > 500) {
      bottleneck = 'stt';
    } else if (recent.apiCallLatency === maxLatency && recent.apiCallLatency > 400) {
      bottleneck = 'api';
    } else if (recent.ttsLatency === maxLatency && recent.ttsLatency > 300) {
      bottleneck = 'tts';
    }

    // Analyze trend
    const firstHalf = this.metrics.slice(0, Math.floor(this.metrics.length / 2));
    const secondHalf = this.metrics.slice(Math.floor(this.metrics.length / 2));
    
    const firstAvg = firstHalf.reduce((sum, m) => sum + m.totalLatency, 0) / firstHalf.length;
    const secondAvg = secondHalf.reduce((sum, m) => sum + m.totalLatency, 0) / secondHalf.length;
    
    let trend: 'improving' | 'degrading' | 'stable' = 'stable';
    const difference = secondAvg - firstAvg;
    if (Math.abs(difference) > 50) {
      trend = difference > 0 ? 'degrading' : 'improving';
    }

    // Generate recommendations
    const recommendations: string[] = [];
    if (recent.sttLatency > 500) {
      recommendations.push('STT processing is slow - consider optimizing audio preprocessing');
    }
    if (recent.apiCallLatency > 400) {
      recommendations.push('API calls are slow - check network connectivity');
    }
    if (recent.ttsLatency > 300) {
      recommendations.push('TTS synthesis is slow - consider audio quality optimization');
    }
    if (recent.totalLatency > 1200) {
      recommendations.push('Total response time exceeds target - optimize critical path');
    }
    if (trend === 'degrading') {
      recommendations.push('Performance is degrading - investigate resource usage');
    }

    return {
      averageTotal: recent.totalLatency,
      bottleneck,
      trend,
      recommendations,
    };
  }

  // Export metrics for external analysis
  exportMetrics(): string {
    return JSON.stringify({
      metrics: this.metrics,
      analysis: this.analyzePerformance(),
      exportedAt: Date.now(),
    }, null, 2);
  }
}

// Singleton instance
export const performanceTracker = new PerformanceTracker(
  process.env.NODE_ENV === 'development'
);

export default PerformanceTracker;
