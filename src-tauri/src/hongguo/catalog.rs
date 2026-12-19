//! 红果片库分类与榜单目录（与 main.js BROWSE_CATEGORIES 1:1 对齐）。

use serde_json::{json, Value};

pub fn browse_categories() -> Value {
    json!([
        { "slug": "real-drama", "label": "真人剧" },
        { "slug": "comic-drama", "label": "漫剧" },
        { "slug": "ai-drama", "label": "AI剧" },
        { "slug": "comic", "label": "漫画" },
        { "slug": "hot-drama", "label": "综合热播榜", "group": "rank" },
        { "slug": "hot-real-drama", "label": "真人热播榜", "group": "rank" },
        { "slug": "hot-comic-drama", "label": "漫剧热播榜", "group": "rank" },
        { "slug": "hot-ai-drama", "label": "AI 热播榜", "group": "rank" }
    ])
}
