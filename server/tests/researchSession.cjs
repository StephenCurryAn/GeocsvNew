module.exports = async function researchSession(server) {
  const url = 'http://127.0.0.1:' + server.address().port + '/api/research/account/session';
  const response = await fetch(url, { method: 'POST' });
  if (!response.ok) throw Error('Cannot start research session');
  const cookie = response.headers.get('set-cookie').split(';')[0];
  return (endpoint, options = {}) => fetch(endpoint, { ...options, headers: { ...options.headers, cookie } });
};
