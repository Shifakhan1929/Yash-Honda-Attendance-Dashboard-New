// Client-side API Service Client for Vercel Serverless Functions

export async function fetchHealth() {
  try {
    const res = await fetch('/api/health');
    return await res.json();
  } catch (err) {
    console.warn('Health check error:', err);
    return { ok: false, error: err.message };
  }
}

export async function fetchState() {
  try {
    const res = await fetch('/api/state');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn('State fetch error:', err);
    return null;
  }
}

export async function postState(payload) {
  try {
    const res = await fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return await res.json();
  } catch (err) {
    console.warn('State sync error:', err);
    return null;
  }
}

export async function postIngest(payload) {
  try {
    const res = await fetch('/api/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return await res.json();
  } catch (err) {
    console.warn('Ingest error:', err);
    return null;
  }
}

export async function resetUserPassword(payload) {
  try {
    const res = await fetch('/api/users/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return await res.json();
  } catch (err) {
    console.warn('Password reset error:', err);
    return { ok: false, error: err.message };
  }
}
