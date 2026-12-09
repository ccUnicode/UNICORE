export const isolationTestPage = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>UNICORE · Prueba de aislamiento UNI2-181</title>
  <style>
    body {font: 18px system-ui; max-width: 44rem; margin: 4rem auto; padding: 0 1rem}
    label {display: block; margin: 0.85rem 0}
    input {display: block; width: 100%; padding: 0.55rem; box-sizing: border-box; font: inherit}
    button {padding: 0.6rem; font: inherit}
    output {display: block; margin-top: 1.5rem; white-space: pre-wrap}
  </style>
</head>
<body>
  <h1>Prueba de aislamiento UNI2-181</h1>
  <p>Preview del backend de UNICORE. Las operaciones usan los endpoints de la aplicación en este despliegue.</p>
  <form id="setup">
    <label>Secreto de arranque del Preview <input id="bootstrap" type="password" required autocomplete="off"></label>
    <label>Contraseña de la cuenta ficticia <input id="password" type="password" required autocomplete="off"></label>
    <button type="submit">Crear cuenta ficticia de Presidencia</button>
  </form>
  <form id="area-form" hidden>
    <label>Nombre de área <input id="area-name" value="PRUEBA-PREVIEW-UNI2-181-20261209" required></label>
    <button type="submit">Crear área</button>
    <button type="button" id="archive" disabled>Archivar área de prueba</button>
  </form>
  <output id="result" aria-live="polite"></output>
  <script>
    const find = (id) => document.getElementById(id);
    const result = find('result');
    let token;
    let area;
    async function request(path, method, payload) {
      const headers = {'Content-Type': 'application/json'};
      if (token) headers.Authorization = 'Bearer ' + token;
      const response = await fetch(path, {method, headers, body: JSON.stringify(payload)});
      if (!response.ok) throw new Error(method + ' ' + path + ': HTTP ' + response.status);
      const text = await response.text();
      return {status: response.status, data: text ? JSON.parse(text) : null};
    }
    find('setup').addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const response = await request('/auth/bootstrap', 'POST', {
          bootstrapSecret: find('bootstrap').value,
          password: find('password').value,
          member: {institution: 'UNI', studentCode: '99991810Z', firstNames: 'Prueba',
            lastNames: 'Aislamiento UNI2-181', major: 'Pruebas', birthDate: '2000-01-01',
            role: 'presidencia', skills: ['prueba aislamiento uni2-181']}
        });
        token = response.data.accessToken;
        find('setup').reset();
        find('setup').hidden = true;
        find('area-form').hidden = false;
        result.textContent = 'Cuenta ficticia creada en el Preview.';
      } catch (error) { result.textContent = error.message; }
    });
    find('area-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      if (area) return;
      const name = find('area-name').value;
      if (name !== 'PRUEBA-PREVIEW-UNI2-181-20261209') return;
      try {
        const response = await request('/areas', 'POST', {name});
        area = response.data;
        find('archive').disabled = false;
        result.textContent = 'POST /areas: HTTP ' + response.status + ' · área #' + area.id + ' · ' + name;
      } catch (error) { result.textContent = error.message; }
    });
    find('archive').addEventListener('click', async () => {
      if (!area) return;
      try {
        const path = '/areas/' + area.id + '/archive';
        const response = await request(path, 'PATCH', {confirmName: area.name});
        find('archive').disabled = true;
        result.textContent = 'PATCH ' + path + ': HTTP ' + response.status + ' · área archivada';
      } catch (error) { result.textContent = error.message; }
    });
  </script>
</body>
</html>`;
