// Storage layer: talks to the Flask server, which keeps every recipe in one SQLite database
// shared by everyone who signs in. The rest of the app only uses these functions.

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  if (res.status === 401) {
    location.href = '/login';
    throw new Error('Please sign in again.');
  }
  if (!res.ok) {
    let msg = `Server error (${res.status})`;
    try { msg = (await res.json()).error || msg; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  return res.status === 204 ? undefined : res.json();
}

// { recipes, password, storage_warning }
export const load = () => api('/recipes');
export const put = recipe => api('/recipes/' + encodeURIComponent(recipe.id), { method: 'PUT', body: recipe });
export const remove = id => api('/recipes/' + encodeURIComponent(id), { method: 'DELETE' });
export const putMany = recipes => api('/recipes/bulk', { method: 'POST', body: { recipes } });
export const removeMany = ids => api('/recipes/delete', { method: 'POST', body: { ids } });
