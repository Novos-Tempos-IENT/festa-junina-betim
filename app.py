from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
import argparse
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import time

ROOT = Path(__file__).resolve().parent
CATEGORIES = ('Infantil ao Fundamental I', 'Fundamental II ao Médio')
KINDS = ('Prenda', 'Tarefa', 'Prenda relâmpago')
WEIGHT_UNIT = 'kg'
SCALE = 1_000_000


def initialize(db):
    db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('admin','operator'))
        );
        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS classes (
            id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, category INTEGER NOT NULL CHECK(category IN (0,1))
        );
        CREATE TABLE IF NOT EXISTS items (
            id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind INTEGER NOT NULL CHECK(kind IN (0,1,2)),
            unit TEXT NOT NULL, base TEXT NOT NULL, points TEXT NOT NULL, UNIQUE(name,kind)
        );
        CREATE TABLE IF NOT EXISTS entries (
            id INTEGER PRIMARY KEY, day TEXT NOT NULL, class_id INTEGER NOT NULL REFERENCES classes(id),
            user_id INTEGER NOT NULL REFERENCES users(id), request_id TEXT NOT NULL UNIQUE
        );
        CREATE TABLE IF NOT EXISTS lines (
            entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
            item_id INTEGER NOT NULL REFERENCES items(id), quantity TEXT NOT NULL, score INTEGER NOT NULL,
            name TEXT NOT NULL, kind INTEGER NOT NULL, unit TEXT NOT NULL, base TEXT NOT NULL, points TEXT NOT NULL,
            PRIMARY KEY(entry_id,item_id)
        );
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY);
    """)
    with db:
        if db.execute("INSERT OR IGNORE INTO settings VALUES ('betim')").rowcount:
            younger = ['Maternal III A', 'Maternal III F', '1º Período A', '1º Período F', '2º Período A', '2º Período F']
            younger += [f'{year}º Ano {group}' for year in range(1, 6) for group in ('A', 'F')]
            older = ['6º Ano A', '6º Ano B', '6º Ano F', '7º Ano A', '7º Ano B', '7º Ano F',
                     '8º Ano A', '9º Ano A', '9º Ano B', '1ª Série L', '2ª Série L']
            db.executemany('INSERT INTO classes(name,category) VALUES (?,?)',
                           [(name, category) for category, names in enumerate((younger, older)) for name in names])
            db.executemany('INSERT INTO items(name,kind,unit,base,points) VALUES (?,0,?,?,?)', [
                ('Tampinhas', 'kg', '1', '9120'), ('Lacres', 'kg', '0.0003', '30'),
                ('Latinhas', 'kg', '1', '3500.08')
            ])


def connect(path):
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    return db


def label(value, max_length):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= max_length:
        raise ValueError('Confira os campos de texto.')
    return value.strip()


def positive(value):
    try:
        raw = str(value).strip().replace(',', '.')
        if len(raw) > 24 or not re.fullmatch(r'(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)', raw):
            raise ValueError
        number = Decimal(raw)
        if not number.is_finite() or not Decimal('0.00000001') <= number <= 1_000_000_000:
            raise ValueError
        return number
    except (InvalidOperation, ValueError):
        raise ValueError('Informe um número positivo entre 0,00000001 e 1 bilhão.') from None


def weight_kg(value):
    try:
        return positive(value)
    except ValueError:
        raise ValueError('Informe um peso em kg entre 0,00000001 e 1 bilhão.') from None


def score(quantity, base, points):
    with localcontext() as ctx:
        ctx.prec = 60
        result = (quantity * Decimal(points) / Decimal(base) * SCALE).to_integral_value(rounding=ROUND_HALF_UP)
    if result > 10**16:
        raise ValueError('A pontuação de um item não pode superar 10 bilhões de pontos.')
    return int(result)


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), 600_000)
    return f'{salt}:{digest.hex()}'


def create_user(db, body, role):
    name = label(body.get('name'), 60).lower()
    password = body.get('password')
    if not isinstance(password, str) or not 10 <= len(password) <= 128:
        raise ValueError('A senha deve ter de 10 a 128 caracteres.')
    return db.execute('INSERT INTO users(name,password,role) VALUES (?,?,?)',
                      (name, password_hash(password), role)).lastrowid


def rows(db, sql, args=()):
    return [dict(row) for row in db.execute(sql, args)]


def state(db, user):
    classes = rows(db, 'SELECT * FROM classes ORDER BY name')
    items = rows(db, 'SELECT * FROM items ORDER BY kind,name')
    entries = rows(db, """SELECT entries.id,day,class_id,classes.name AS class_name,users.name AS operator
                          FROM entries JOIN classes ON classes.id=class_id JOIN users ON users.id=user_id
                          ORDER BY day DESC,entries.id DESC""")
    by_entry = {entry['id']: entry for entry in entries}
    totals = {group['id']: 0 for group in classes}
    for entry in entries:
        entry['lines'] = []
        entry['score'] = 0
    for line in rows(db, 'SELECT * FROM lines ORDER BY entry_id,kind,name'):
        entry = by_entry[line['entry_id']]
        entry['lines'].append(line)
        entry['score'] += line['score']
        totals[entry['class_id']] += line['score']
    for group in classes:
        group['score'] = str(totals[group['id']])
    for entry in entries:
        entry['score'] = str(entry['score'])
        for line in entry['lines']:
            line['score'] = str(line['score'])
    return {'user': dict(user), 'categories': CATEGORIES, 'kinds': KINDS, 'classes': classes,
            'items': items, 'entries': entries}


def save_entry(db, body, user):
    day = date.fromisoformat(body.get('day', '')).isoformat()
    class_id = int(body.get('class_id', 0))
    request_id = label(body.get('request_id'), 64)
    if not db.execute('SELECT 1 FROM classes WHERE id=?', (class_id,)).fetchone():
        raise ValueError('Selecione uma turma cadastrada.')
    if not isinstance(body.get('lines'), list) or not 1 <= len(body['lines']) <= 100:
        raise ValueError('Adicione de 1 a 100 itens ao lançamento.')
    previous = db.execute('SELECT id,user_id FROM entries WHERE request_id=?', (request_id,)).fetchone()
    if previous:
        if user['id'] != previous['user_id']:
            raise ValueError('Identificador de lançamento já utilizado.')
        return previous['id']
    entry_id = db.execute('INSERT INTO entries(day,class_id,user_id,request_id) VALUES (?,?,?,?)',
                          (day, class_id, user['id'], request_id)).lastrowid
    for line in body['lines']:
        item = db.execute('SELECT * FROM items WHERE id=?', (int(line['item_id']),)).fetchone()
        if not item or item['unit'] != WEIGHT_UNIT:
            raise ValueError('Selecione um item com regra de pontuação em kg.')
        if line.get('rule') != [item['kind'], item['unit'], item['base'], item['points']]:
            raise ValueError('A regra de um item mudou. Atualize a página e confira os valores antes de salvar.')
        weight = weight_kg(line['weight_kg'])
        points = score(weight, item['base'], item['points'])
        db.execute('INSERT INTO lines VALUES (?,?,?,?,?,?,?,?,?)',
                   (entry_id, item['id'], format(weight, 'f'), points, item['name'], item['kind'],
                    item['unit'], item['base'], item['points']))
    return entry_id


class Handler(BaseHTTPRequestHandler):
    def send_content(self, status, content, content_type='application/json; charset=utf-8', cookie=None):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy',
                         "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
        if cookie:
            self.send_header('Set-Cookie', cookie)
        self.end_headers()
        self.wfile.write(content)

    def reply(self, status, data, cookie=None):
        self.send_content(status, json.dumps(data, ensure_ascii=False).encode(), cookie=cookie)

    def token(self):
        cookie = SimpleCookie(self.headers.get('Cookie', ''))
        return cookie['festa'].value if 'festa' in cookie else ''

    def session(self, db):
        return db.execute("""SELECT users.id,name,role FROM sessions JOIN users ON users.id=user_id
                             WHERE token=? AND expires>?""", (self.token(), int(time.time()))).fetchone()

    def do_GET(self):
        path = urlsplit(self.path).path
        static = {'/': ('index.html', 'text/html'), '/style.css': ('style.css', 'text/css'),
                  '/app.js': ('app.js', 'text/javascript'), '/logo-novos-tempos.png': ('logo-novos-tempos.png', 'image/png')}
        if path in static:
            name, mime = static[path]
            content_type = mime if mime == 'image/png' else mime + '; charset=utf-8'
            self.send_content(200, (ROOT / name).read_bytes(), content_type)
            return
        if path != '/api/state':
            self.reply(404, {'error': 'Página não encontrada.'})
            return
        with connect(self.server.database) as db:
            db.execute('BEGIN')
            user = self.session(db)
            if user:
                self.reply(200, state(db, user))
            else:
                self.reply(200, {'setup': not db.execute('SELECT 1 FROM users LIMIT 1').fetchone(),
                                 'local': self.client_address[0] == '127.0.0.1'})

    def new_session(self, db, user_id):
        token = secrets.token_urlsafe(32)
        age = 12 * 60 * 60
        now = int(time.time())
        db.execute('DELETE FROM sessions WHERE expires<=? OR token=?', (now, self.token()))
        db.execute('INSERT INTO sessions VALUES (?,?,?)', (token, user_id, now + age))
        return f'festa={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}'

    def do_POST(self):
        path = urlsplit(self.path).path
        origin = self.headers.get('Origin')
        if (self.headers.get_content_type() != 'application/json'
                or origin not in {None, 'http://' + self.headers.get('Host', ''), 'https://' + self.headers.get('Host', '')}):
            self.reply(403, {'error': 'Origem da solicitação inválida.'})
            return
        try:
            size = int(self.headers.get('Content-Length', 0))
            if not 0 < size <= 65_536:
                raise ValueError('Solicitação inválida.')
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError('Solicitação inválida.')
            with connect(self.server.database) as db:
                db.execute('BEGIN IMMEDIATE')
                status, result, cookie = self.mutate(db, path, body)
            self.reply(status, result, cookie)
        except (ValueError, KeyError, TypeError, OverflowError) as exc:
            message = str(exc)
            self.reply(400, {'error': message if type(exc) is ValueError and message.endswith('.') else 'Confira os dados informados.'})
        except sqlite3.IntegrityError:
            self.reply(409, {'error': 'Já existe um cadastro com esse nome ou um item foi selecionado duas vezes.'})
        except sqlite3.OperationalError:
            self.reply(503, {'error': 'O banco de dados está indisponível. Tente novamente.'})

    def mutate(self, db, path, body):
        if path == '/api/setup':
            if self.client_address[0] != '127.0.0.1' or db.execute('SELECT 1 FROM users LIMIT 1').fetchone():
                return 403, {'error': 'A configuração inicial é feita no computador que executa o sistema.'}, None
            user_id = create_user(db, body, 'admin')
            return 200, {}, self.new_session(db, user_id)
        if path == '/api/login':
            name = label(body.get('name'), 60).lower()
            password = label_password(body.get('password'))
            user = db.execute('SELECT * FROM users WHERE name=?', (name,)).fetchone()
            salt = user['password'].split(':')[0] if user else '0' * 32
            attempt = password_hash(password, salt)
            if not user or not hmac.compare_digest(attempt, user['password']):
                return 401, {'error': 'Usuário ou senha inválidos.'}, None
            return 200, {}, self.new_session(db, user['id'])
        user = self.session(db)
        if not user:
            return 401, {'error': 'Entre novamente para continuar.'}, None
        if path == '/api/logout':
            db.execute('DELETE FROM sessions WHERE token=?', (self.token(),))
            return 200, {}, 'festa=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'
        if path == '/api/entries':
            return 200, {'id': save_entry(db, body, user)}, None
        if user['role'] != 'admin':
            return 403, {'error': 'Essa ação é reservada ao administrador.'}, None
        if path == '/api/classes':
            name, category = label(body.get('name'), 80), int(body.get('category', -1))
            if category not in range(len(CATEGORIES)):
                raise ValueError('Selecione uma categoria.')
            if body.get('id'):
                db.execute('UPDATE classes SET name=?, category=? WHERE id=?', (name, category, int(body['id'])))
            else:
                db.execute('INSERT INTO classes(name,category) VALUES (?,?)', (name, category))
        elif path == '/api/items':
            kind = int(body.get('kind', -1))
            if kind not in range(len(KINDS)):
                raise ValueError('Selecione um tipo de item.')
            if body.get('unit', WEIGHT_UNIT) != WEIGHT_UNIT:
                raise ValueError('As regras de pontuação usam apenas kg.')
            values = (label(body.get('name'), 100), kind, WEIGHT_UNIT,
                      format(weight_kg(body.get('base')), 'f'), format(positive(body.get('points')), 'f'))
            if body.get('id'):
                db.execute('UPDATE items SET name=?,kind=?,unit=?,base=?,points=? WHERE id=?', (*values, int(body['id'])))
            else:
                db.execute('INSERT INTO items(name,kind,unit,base,points) VALUES (?,?,?,?,?)', values)
        elif path == '/api/operators':
            create_user(db, body, 'operator')
        elif path == '/api/delete-entry':
            if not db.execute('DELETE FROM entries WHERE id=?', (int(body['id']),)).rowcount:
                return 404, {'error': 'Lançamento não encontrado.'}, None
        else:
            return 404, {'error': 'Página não encontrada.'}, None
        return 200, {}, None


def label_password(value):
    if not isinstance(value, str) or not 1 <= len(value) <= 128:
        raise ValueError('Informe a senha.')
    return value


def main():
    parser = argparse.ArgumentParser(description='Sistema de pontuação da Festa Junina de Betim')
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8765)
    args = parser.parse_args()
    database = ROOT / 'festa-junina.sqlite3'
    with connect(database) as db:
        initialize(db)
    with ThreadingHTTPServer((args.host, args.port), Handler) as server:
        server.database = database
        print(f'Festa Junina Betim • http://127.0.0.1:{args.port}', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
