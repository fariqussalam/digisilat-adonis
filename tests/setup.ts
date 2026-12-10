// Global test preload: deterministic env for every suite (see bunfig.toml).
process.env.APP_KEY ??= 'test-only-digisilat-bun-rewrite-0123456789abcdef'
process.env.NODE_ENV ??= 'test'
process.env.TZ ??= 'Asia/Jakarta'
