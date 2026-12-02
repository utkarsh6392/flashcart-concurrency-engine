(() => {
  'use strict';

  const state = {
    items: [],
    itemFeedback: {}
  };

  const els = {
    telNode: document.getElementById('tel-node'),
    telRedis: document.getElementById('tel-redis'),
    dotRedis: document.getElementById('dot-redis'),
    telPostgres: document.getElementById('tel-postgres'),
    dotPostgres: document.getElementById('dot-postgres'),
    telLatency: document.getElementById('tel-latency'),
    inventoryGrid: document.getElementById('inventory-grid'),
    stressSelect: document.getElementById('stress-item-select'),
    btnRunSpike: document.getElementById('btn-run-spike'),
    btnRefresh: document.getElementById('btn-refresh'),
    btnReset: document.getElementById('btn-reset'),
    stressResults: document.getElementById('stress-results'),
    resTotal: document.getElementById('res-total'),
    resConfirmed: document.getElementById('res-confirmed'),
    resOversold: document.getElementById('res-oversold'),
    resRejected: document.getElementById('res-rejected'),
    resLatency: document.getElementById('res-latency'),
    resSplitText: document.getElementById('res-split-text'),
    splitBar1: document.getElementById('split-bar-1'),
    splitBar2: document.getElementById('split-bar-2'),
    resNode1: document.getElementById('res-node-1'),
    resNode2: document.getElementById('res-node-2'),
    ordersCount: document.getElementById('orders-count'),
    ordersTbody: document.getElementById('orders-tbody')
  };

  function formatPrice(cents) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0
    }).format(cents / 100);
  }

  function formatTimestamp(iso) {
    const date = new Date(iso);
    return date.toISOString().replace('T', ' ').slice(0, 23);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&')
      .replace(/</g, '<')
      .replace(/>/g, '>')
      .replace(/"/g, '"');
  }

  function updateLatencyAndNode(node, latencyMs) {
    if (node) {
      els.telNode.textContent = node;
    }
    if (typeof latencyMs === 'number') {
      els.telLatency.textContent = `${latencyMs.toFixed(1)} ms`;
    }
  }

  async function apiRequest(url, options = {}) {
    const start = performance.now();
    const response = await fetch(url, options);
    const latencyMs = performance.now() - start;
    const data = await response.json().catch(() => ({}));
    const node = data.handledBy || response.headers.get('X-Served-By') || 'unknown';
    return { ok: response.ok, status: response.status, data, node, latencyMs };
  }

  async function loadHealth() {
    try {
      const { data, node, latencyMs } = await apiRequest('/api/health');
      updateLatencyAndNode(node, latencyMs);

      const redisOk = data.services?.redis?.status === 'connected';
      const pgOk = data.services?.postgres?.status === 'connected';

      els.dotRedis.className = `status-dot ${redisOk ? 'ok' : 'err'}`;
      els.telRedis.textContent = redisOk ? 'Connected' : 'Degraded';

      els.dotPostgres.className = `status-dot ${pgOk ? 'ok' : 'err'}`;
      els.telPostgres.textContent = pgOk ? 'Connected' : 'Degraded';
    } catch (_err) {
      els.dotRedis.className = 'status-dot err';
      els.telRedis.textContent = 'Unreachable';
      els.dotPostgres.className = 'status-dot err';
      els.telPostgres.textContent = 'Unreachable';
    }
  }

  function renderInventory() {
    const selectedBefore = els.stressSelect.value;

    els.inventoryGrid.innerHTML = state.items
      .map((item) => {
        const pct =
          item.initialStock > 0
            ? Math.round((item.stock / item.initialStock) * 100)
            : 0;
        const soldOut = item.stock <= 0;
        const feedback = state.itemFeedback[item.id];

        return `
          <article class="card item-card">
            <div class="item-top">
              <div>
                <div class="item-category">${escapeHtml(item.category)}</div>
                <h3 class="item-name">${escapeHtml(item.name)}</h3>
              </div>
              <span class="item-price mono">${formatPrice(item.priceCents)}</span>
            </div>

            <div class="stock-block">
              <div class="stock-meta">
                <span class="stock-state ${soldOut ? 'exhausted' : 'available'}">
                  <span class="status-dot ${soldOut ? 'err' : 'ok'}"></span>
                  ${soldOut ? 'Sold Out' : 'In Stock'}
                </span>
                <span class="stock-count mono">${item.stock} / ${item.initialStock} units</span>
              </div>
              <div class="progress-track">
                <div
                  class="progress-fill ${soldOut ? 'exhausted' : ''}"
                  style="width: ${pct}%"
                ></div>
              </div>
            </div>

            <div class="item-actions">
              <button
                type="button"
                class="btn btn-primary"
                data-buy-id="${escapeHtml(item.id)}"
                ${soldOut ? 'disabled' : ''}
              >
                ${soldOut ? 'Sold Out' : 'Purchase Unit'}
              </button>
              <div class="item-feedback mono ${feedback ? feedback.type : ''}">
                ${feedback ? escapeHtml(feedback.text) : ''}
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    els.stressSelect.innerHTML = state.items
      .map(
        (item) =>
          `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)} (${item.stock}/${item.initialStock} remaining)</option>`
      )
      .join('');

    if (selectedBefore && state.items.some((i) => i.id === selectedBefore)) {
      els.stressSelect.value = selectedBefore;
    }
  }

  async function loadItems() {
    const { ok, data, node, latencyMs } = await apiRequest('/api/items');
    updateLatencyAndNode(node, latencyMs);
    if (ok && Array.isArray(data.items)) {
      state.items = data.items;
      renderInventory();
    }
  }

  function renderOrders(orders, totalCount) {
    els.ordersCount.textContent = String(totalCount);

    if (!orders.length) {
      els.ordersTbody.innerHTML =
        '<tr><td colspan="5" class="empty-cell">No confirmed orders recorded.</td></tr>';
      return;
    }

    els.ordersTbody.innerHTML = orders
      .map(
        (order) => `
        <tr>
          <td class="mono">#${String(order.id).padStart(5, '0')}</td>
          <td>${escapeHtml(order.item_name)}</td>
          <td class="mono">${escapeHtml(order.user_id)}</td>
          <td><span class="node-tag mono">${escapeHtml(order.handled_by)}</span></td>
          <td class="mono align-right">${formatTimestamp(order.created_at)}</td>
        </tr>
      `
      )
      .join('');
  }

  async function loadOrders() {
    const { ok, data, node, latencyMs } = await apiRequest('/api/orders?limit=100');
    updateLatencyAndNode(node, latencyMs);
    if (ok && Array.isArray(data.orders)) {
      renderOrders(data.orders, data.totalCount ?? data.orders.length);
    }
  }

  async function handleSinglePurchase(itemId) {
    const button = els.inventoryGrid.querySelector(`[data-buy-id="${CSS.escape(itemId)}"]`);
    if (button) button.disabled = true;

    try {
      const requestId = `single-${Date.now()}`;
      const { status, data, node, latencyMs } = await apiRequest(
        `/api/buy/${encodeURIComponent(itemId)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: 'manual-buyer', requestId })
        }
      );

      updateLatencyAndNode(node, latencyMs);

      if (status === 201) {
        state.itemFeedback[itemId] = {
          type: 'ok',
          text: `Order #${data.order.id} confirmed via ${node} (${latencyMs.toFixed(1)} ms)`
        };
      } else if (status === 409) {
        state.itemFeedback[itemId] = {
          type: 'err',
          text: `409 Sold Out via ${node} (${latencyMs.toFixed(1)} ms)`
        };
      } else {
        state.itemFeedback[itemId] = {
          type: 'err',
          text: `Error ${status} via ${node}`
        };
      }

      await Promise.all([loadItems(), loadOrders()]);
    } catch (_err) {
      state.itemFeedback[itemId] = { type: 'err', text: 'Network request failed' };
      renderInventory();
    }
  }

  async function runConcurrencySpike() {
    const itemId = els.stressSelect.value;
    if (!itemId) return;

    const targetItem = state.items.find((i) => i.id === itemId);
    const stockBefore = targetItem ? targetItem.stock : 0;
    const totalRequests = 100;

    els.btnRunSpike.disabled = true;
    els.btnRunSpike.textContent = 'Executing 100 Parallel Requests...';

    try {
      const batchId = Date.now().toString(36);
      const requests = Array.from({ length: totalRequests }, (_, idx) =>
        apiRequest(`/api/buy/${encodeURIComponent(itemId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: `spike-user-${String(idx + 1).padStart(3, '0')}`,
            requestId: `spike-${batchId}-${idx + 1}`
          })
        })
      );

      const results = await Promise.all(requests);

      let confirmed = 0;
      let rejected = 0;
      let node1Count = 0;
      let node2Count = 0;
      let totalLatency = 0;

      for (const res of results) {
        totalLatency += res.latencyMs;
        if (res.status === 201) confirmed += 1;
        if (res.status === 409) rejected += 1;
        if (res.node === 'flashcart-api-1') node1Count += 1;
        else if (res.node === 'flashcart-api-2') node2Count += 1;
      }

      const avgLatency = totalLatency / totalRequests;
      const oversold = Math.max(0, confirmed - stockBefore);
      const knownTotal = node1Count + node2Count || 1;
      const pct1 = Math.round((node1Count / knownTotal) * 100);
      const pct2 = 100 - pct1;

      els.resTotal.textContent = String(totalRequests);
      els.resConfirmed.textContent = String(confirmed);
      els.resOversold.textContent = String(oversold);
      els.resOversold.className = `metric-value mono ${oversold === 0 ? 'text-ok' : 'text-err'}`;
      els.resRejected.textContent = String(rejected);
      els.resLatency.textContent = `${avgLatency.toFixed(1)} ms`;
      els.resNode1.textContent = `${node1Count} (${pct1}%)`;
      els.resNode2.textContent = `${node2Count} (${pct2}%)`;
      els.resSplitText.textContent = `${node1Count} / ${node2Count} split`;
      els.splitBar1.style.width = `${pct1}%`;
      els.splitBar2.style.width = `${pct2}%`;
      els.stressResults.hidden = false;

      updateLatencyAndNode(results[results.length - 1]?.node, avgLatency);
      await Promise.all([loadItems(), loadOrders()]);
    } finally {
      els.btnRunSpike.disabled = false;
      els.btnRunSpike.textContent = 'Run 100-User Spike';
    }
  }

  async function resetInventory() {
    els.btnReset.disabled = true;
    els.btnReset.textContent = 'Resetting...';
    try {
      const { ok, node, latencyMs } = await apiRequest('/api/reset', {
        method: 'POST'
      });
      updateLatencyAndNode(node, latencyMs);
      if (ok) {
        state.itemFeedback = {};
        els.stressResults.hidden = true;
        await Promise.all([loadItems(), loadOrders(), loadHealth()]);
      }
    } finally {
      els.btnReset.disabled = false;
      els.btnReset.textContent = 'Reset Inventory';
    }
  }

  els.inventoryGrid.addEventListener('click', (event) => {
    const button = event.target.closest('[data-buy-id]');
    if (!button || button.disabled) return;
    handleSinglePurchase(button.getAttribute('data-buy-id'));
  });

  els.btnRunSpike.addEventListener('click', runConcurrencySpike);
  els.btnReset.addEventListener('click', resetInventory);
  els.btnRefresh.addEventListener('click', () => {
    Promise.all([loadHealth(), loadItems(), loadOrders()]);
  });

  async function init() {
    await Promise.all([loadHealth(), loadItems(), loadOrders()]);
    window.setInterval(loadHealth, 15000);
  }

  init();
})();