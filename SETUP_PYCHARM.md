# Guía: Subir el proyecto desde PyCharm a GitHub

## Repositorio destino
```
https://github.com/Carlospromo/eleccionescastillayleon
```

---

## Opción A: Desde la terminal integrada de PyCharm

Abre **Terminal** (barra inferior de PyCharm) y ejecuta:

```bash
cd /ruta/a/elecciones-cyl

git init
git remote add origin https://github.com/Carlospromo/eleccionescastillayleon.git
git add .
git commit -m "feat: Dashboard electoral Cortes de Castilla y León 2026"
git branch -M main
git push -u origin main
```

Si el repo ya tiene contenido (README, LICENSE...) y da error de historiales divergentes:

```bash
git pull origin main --allow-unrelated-histories
git push -u origin main
```

---

## Opción B: Desde la interfaz gráfica de PyCharm

### 1. Abrir el proyecto
- **File → Open** → selecciona la carpeta `elecciones-cyl`

### 2. Inicializar Git
- **VCS → Enable Version Control Integration** → selecciona **Git** → OK

### 3. Conectar al repositorio remoto
- **Git → Manage Remotes** (o menú **Git → Remote → Add**)
- Name: `origin`
- URL: `https://github.com/Carlospromo/eleccionescastillayleon.git`
- OK

### 4. Añadir ficheros
- Abre la pestaña **Commit** (panel lateral izquierdo)
- Marca **todos los ficheros** con checkbox (Unversioned Files)
- Escribe un mensaje de commit:
  ```
  feat: Dashboard electoral Cortes de Castilla y León 2026
  ```
- Pulsa **Commit**

### 5. Push
- **Git → Push** (o Ctrl+Shift+K / Cmd+Shift+K)
- Verifica que aparece `origin/main`
- Pulsa **Push**

### 6. Autenticación
PyCharm pedirá credenciales de GitHub. Tienes dos opciones:

**Token personal (recomendado):**
1. Ve a https://github.com/settings/tokens
2. Generate new token (classic)
3. Selecciona scope: `repo`
4. Copia el token
5. En PyCharm, cuando pida password, pega el token

**Cuenta GitHub integrada:**
1. **Settings → Version Control → GitHub**
2. Pulsa **+** → Log In via GitHub
3. Autoriza PyCharm

---

## Estructura que se subirá

```
eleccionescastillayleon/
├── .gitignore
├── .env.example
├── Procfile
├── README.md
├── railway.json
├── requirements.txt
├── app.py
├── config.py
├── demo_data.py
├── templates/
│   └── index.html
└── static/
    ├── css/
    │   └── style.css
    ├── js/
    │   └── app.js
    └── data/
        └── provinces.geojson
```

---

## Después del push: Despliegue en Railway

1. Entra en https://railway.app → **New Project → Deploy from GitHub Repo**
2. Selecciona `Carlospromo/eleccionescastillayleon`
3. Railway detectará automáticamente el Procfile
4. Añade variables de entorno:
   - `DEMO_MODE=true`
   - `REFRESH_INTERVAL=30`
5. Para noche electoral, cambia:
   - `DEMO_MODE=false`
   - `ELECTORAL_BASE_URL=https://servidor-electoral.jcyl.es`
6. En **Settings → Networking → Public Networking** genera un dominio
7. Opcionalmente, asigna un dominio personalizado (CNAME)
