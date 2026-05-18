/**
 * Query Cache Utility
 * Caches query results for improved performance
 */

export interface CacheEntry<T = unknown> {
  key: string;
  data: T;
  createdAt: Date;
  expiresAt: Date;
  hitCount: number;
  sizeBytes: number;
}

export interface CacheOptions {
  maxEntries?: number;
  defaultTtlMs?: number;
  maxSizeBytes?: number;
}

export interface CacheStats {
  totalEntries: number;
  totalSizeBytes: number;
  hitCount: number;
  missCount: number;
  hitRate: number;
  oldestEntry: Date | null;
  newestEntry: Date | null;
}

class QueryCacheManager {
  private cache: Map<string, CacheEntry> = new Map();
  private maxEntries: number;
  private defaultTtlMs: number;
  private maxSizeBytes: number;
  private hitCount: number = 0;
  private missCount: number = 0;

  constructor(options: CacheOptions = {}) {
    this.maxEntries = options.maxEntries || 500;
    this.defaultTtlMs = options.defaultTtlMs || 5 * 60 * 1000; // 5 minutes default
    this.maxSizeBytes = options.maxSizeBytes || 50 * 1024 * 1024; // 50MB default
  }

  /**
   * Generate cache key from query and parameters
   */
  generateKey(query: string, server: string, database: string): string {
    const normalized = query.replace(/\s+/g, ' ').trim().toLowerCase();
    return `${server}:${database}:${this.hashString(normalized)}`;
  }

  /**
   * Simple hash function for cache keys
   */
  private hashString(str: string): string {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32bit integer
    }
    return Math.abs(hash).toString(36);
  }

  /**
   * Estimate size of data in bytes
   */
  private estimateSize(data: unknown): number {
    return JSON.stringify(data).length * 2; // Rough estimate (UTF-16)
  }

  /**
   * Get cached result
   */
  get<T>(key: string): T | null {
    const entry = this.cache.get(key);

    if (!entry) {
      this.missCount++;
      return null;
    }

    // Check if expired
    if (new Date() > entry.expiresAt) {
      this.cache.delete(key);
      this.missCount++;
      return null;
    }

    // Update hit count
    entry.hitCount++;
    this.hitCount++;

    return entry.data as T;
  }

  /**
   * Set cached result
   */
  set<T>(key: string, data: T, ttlMs?: number): void {
    const sizeBytes = this.estimateSize(data);
    const ttl = ttlMs || this.defaultTtlMs;

    // Evict entries if needed
    this.evictIfNeeded(sizeBytes);

    const entry: CacheEntry<T> = {
      key,
      data,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + ttl),
      hitCount: 0,
      sizeBytes
    };

    this.cache.set(key, entry);
  }

  /**
   * Check if key exists and is valid
   */
  has(key: string): boolean {
    const entry = this.cache.get(key);
    if (!entry) return false;
    if (new Date() > entry.expiresAt) {
      this.cache.delete(key);
      return false;
    }
    return true;
  }

  /**
   * Delete a specific cache entry
   */
  delete(key: string): boolean {
    return this.cache.delete(key);
  }

  /**
   * Clear all cache entries
   */
  clear(): void {
    this.cache.clear();
    this.hitCount = 0;
    this.missCount = 0;
  }

  /**
   * Clear expired entries
   */
  clearExpired(): number {
    const now = new Date();
    let cleared = 0;

    for (const [key, entry] of this.cache.entries()) {
      if (now > entry.expiresAt) {
        this.cache.delete(key);
        cleared++;
      }
    }

    return cleared;
  }

  /**
   * Evict entries to make room for new data
   */
  private evictIfNeeded(newSizeBytes: number): void {
    // Check entry count limit
    while (this.cache.size >= this.maxEntries) {
      this.evictLeastValuable();
    }

    // Check size limit
    let currentSize = this.getTotalSize();
    while (currentSize + newSizeBytes > this.maxSizeBytes && this.cache.size > 0) {
      this.evictLeastValuable();
      currentSize = this.getTotalSize();
    }
  }

  /**
   * Evict the least valuable entry (LRU with hit count consideration)
   */
  private evictLeastValuable(): void {
    let leastValuable: string | null = null;
    let lowestScore = Infinity;

    for (const [key, entry] of this.cache.entries()) {
      // Score based on hit count and age
      const ageMs = Date.now() - entry.createdAt.getTime();
      const score = entry.hitCount / (ageMs / 1000 / 60); // hits per minute

      if (score < lowestScore) {
        lowestScore = score;
        leastValuable = key;
      }
    }

    if (leastValuable) {
      this.cache.delete(leastValuable);
    }
  }

  /**
   * Get total size of all cached data
   */
  private getTotalSize(): number {
    let total = 0;
    for (const entry of this.cache.values()) {
      total += entry.sizeBytes;
    }
    return total;
  }

  /**
   * Get cache statistics
   */
  getStats(): CacheStats {
    let oldestEntry: Date | null = null;
    let newestEntry: Date | null = null;

    for (const entry of this.cache.values()) {
      if (!oldestEntry || entry.createdAt < oldestEntry) {
        oldestEntry = entry.createdAt;
      }
      if (!newestEntry || entry.createdAt > newestEntry) {
        newestEntry = entry.createdAt;
      }
    }

    const totalRequests = this.hitCount + this.missCount;

    return {
      totalEntries: this.cache.size,
      totalSizeBytes: this.getTotalSize(),
      hitCount: this.hitCount,
      missCount: this.missCount,
      hitRate: totalRequests > 0 ? this.hitCount / totalRequests : 0,
      oldestEntry,
      newestEntry
    };
  }

  /**
   * Get all cache keys
   */
  getKeys(): string[] {
    return Array.from(this.cache.keys());
  }

  /**
   * Get cache entry metadata (without data)
   */
  getEntryInfo(key: string): Omit<CacheEntry, 'data'> | null {
    const entry = this.cache.get(key);
    if (!entry) return null;

    const { data, ...info } = entry;
    return info;
  }
}

// Singleton instance
export const queryCache = new QueryCacheManager();

/**
 * Format cache statistics for display
 */
export function formatCacheStats(stats: CacheStats): string {
  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  };

  let output = `## Query Cache Statistics\n\n`;
  output += `- **Total Entries:** ${stats.totalEntries}\n`;
  output += `- **Total Size:** ${formatBytes(stats.totalSizeBytes)}\n`;
  output += `- **Hit Count:** ${stats.hitCount}\n`;
  output += `- **Miss Count:** ${stats.missCount}\n`;
  output += `- **Hit Rate:** ${(stats.hitRate * 100).toFixed(2)}%\n`;

  if (stats.oldestEntry) {
    output += `- **Oldest Entry:** ${stats.oldestEntry.toISOString()}\n`;
  }
  if (stats.newestEntry) {
    output += `- **Newest Entry:** ${stats.newestEntry.toISOString()}\n`;
  }

  return output;
}
