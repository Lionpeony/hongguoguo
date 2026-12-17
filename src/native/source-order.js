// SPDX-License-Identifier: GPL-3.0-only
'use strict';

const SOURCE_IDS = Object.freeze(['app_race', 'app', 'web', 'openhongguo', 'sdk']);
const LEGACY_DEFAULT_ORDER = Object.freeze(['openhongguo', 'sdk', 'app', 'web']);

function resolveEffectiveSourceOrder(savedOrder) {
  const list = Array.isArray(savedOrder) ? savedOrder.map(String) : [];
  const isLegacyDefault = list.length === LEGACY_DEFAULT_ORDER.length
    && list.every((id, idx) => id === LEGACY_DEFAULT_ORDER[idx]);
  return isLegacyDefault ? [...SOURCE_IDS] : normalizeSourceOrder(savedOrder);
}

function normalizeSourceOrder(input) {
  const requested = Array.isArray(input) ? input.map(String) : [];
  const order = [];
  for (const id of requested) {
    if (SOURCE_IDS.includes(id) && !order.includes(id)) order.push(id);
  }
  for (const id of SOURCE_IDS) if (!order.includes(id)) order.push(id);
  return order;
}

// 每个实例拥有独立顺序，测试与多运行时互不影响；默认单例保持既有调用方式。
function createSourceOrderStore(initial = SOURCE_IDS) {
  let activeOrder = normalizeSourceOrder(initial);
  return {
    setSourceOrder(value) {
      activeOrder = normalizeSourceOrder(value);
      return [...activeOrder];
    },
    getSourceOrder() {
      return [...activeOrder];
    },
  };
}

const defaultStore = createSourceOrderStore();

function setSourceOrder(value) {
  return defaultStore.setSourceOrder(value);
}

function getSourceOrder() {
  return defaultStore.getSourceOrder();
}

module.exports = { SOURCE_IDS, normalizeSourceOrder, resolveEffectiveSourceOrder, createSourceOrderStore, setSourceOrder, getSourceOrder };
