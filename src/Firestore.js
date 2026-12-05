'use strict';

function wire_(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number' && Number.isFinite(v))
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(wire_) } };
  if (v && typeof v === 'object')
    return {
      mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, wire_(x)])) }
    };
  throw new Error('Unsupported database value.');
}
function unwire_(v) {
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(unwire_);
  if ('mapValue' in v)
    return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, unwire_(x)]));
  if ('integerValue' in v) return Number(v.integerValue);
  return Object.values(v)[0];
}
function firestore_(project, generation = '', staging = false) {
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project || ''))
    problem_('setup', 'Configure the Rubaroo Google Cloud project.');
  const root = 'projects/' + project + '/databases/(default)/documents',
    api = 'https://firestore.googleapis.com/v1/' + root;
  if (generation && !/^[a-f0-9]{32}$/.test(generation)) throw Error('Invalid restore generation.');
  const prefix = generation ? 'r' + generation + '_' : '';
  const collectionId = (col) =>
    ['system', 'ops'].includes(col) || (col === 'mail' && !staging) ? col : prefix + col;
  const physical = (path) => path.replace(/^[^/]+/, collectionId);
  let oauthToken;
  function request(method, suffix, body) {
    if (!oauthToken) oauthToken = ScriptApp.getOAuthToken();
    const op = {
      url: api + suffix,
      method,
      headers: { Authorization: 'Bearer ' + oauthToken },
      muteHttpExceptions: true
    };
    if (body) {
      op.contentType = 'application/json';
      op.payload = JSON.stringify(body);
    }
    return op;
  }
  function unpack(response, method, allowMissing) {
    const code = response.getResponseCode(),
      raw = response.getContentText();
    if (code === 404 && allowMissing) return null;
    if (code < 200 || code >= 300) {
      let status = '';
      try {
        status = JSON.parse(raw).error.status;
      } catch (e) {}
      if (
        code === 409 ||
        code === 412 ||
        status === 'FAILED_PRECONDITION' ||
        status === 'ALREADY_EXISTS'
      )
        problem_('busy', 'Another change arrived. Retrying.');
      if (code === 429 || code >= 500)
        problem_('temporary', 'The database is busy. Your draft can retry.');
      console.error('Firestore operation failed', method, code, status);
      problem_(
        'configuration',
        'The app could not access the database. Contact the Rubaroo maintainer.'
      );
    }
    return JSON.parse(raw || '{}');
  }
  function send(method, suffix, body, allowMissing) {
    const { url, ...options } = request(method, suffix, body);
    return unpack(UrlFetchApp.fetch(url, options), method, allowMissing);
  }
  function row(d) {
    return {
      path: d.name.slice(root.length + 1).replace(new RegExp('^' + prefix), ''),
      token: d.updateTime,
      value: unwire_({ mapValue: { fields: d.fields || {} } })
    };
  }
  function query(collection, extra, readTime) {
    return send('post', ':runQuery', {
      structuredQuery: { from: [{ collectionId: collectionId(collection) }], ...extra },
      ...(readTime ? { readTime } : {})
    })
      .filter((item) => item.document)
      .map((item) => row(item.document));
  }
  function prefixQuery(col, start, fields, end = start + '\uf8ff') {
    const field = { fieldPath: '__name__' },
      base = root + '/' + collectionId(col) + '/';
    return {
      ...(fields ? { select: { fields: fields.map((fieldPath) => ({ fieldPath })) } } : {}),
      orderBy: [{ field, direction: 'ASCENDING' }],
      startAt: { values: [{ referenceValue: base + start }], before: true },
      endAt: { values: [{ referenceValue: base + end }], before: false }
    };
  }
  return {
    get(path) {
      const d = send(
        'get',
        '/' + physical(path).split('/').map(encodeURIComponent).join('/'),
        null,
        true
      );
      return d ? row(d) : null;
    },
    many(paths) {
      if (!paths.length) return {};
      return Object.fromEntries(
        send('post', ':batchGet', { documents: paths.map((p) => root + '/' + physical(p)) })
          .filter((r) => r.found)
          .map((r) => {
            const d = row(r.found);
            return [d.path, d];
          })
      );
    },
    prefix(col, prefix, fields) {
      return query(col, prefixQuery(col, prefix, fields));
    },
    range(col, start, end, fields) {
      return query(col, prefixQuery(col, start, fields, end));
    },
    calendarMonth(id, month, fy, withAccess = false, nearby = false) {
      const first = month + '-01',
        start = nearby ? addMonths_(first, -1) : first,
        end = addDays_(addMonths_(first, nearby ? 2 : 1), -1);
      const books = [...new Set([fiscal_(start), fy, fiscal_(end)])].map(
        (year) => 'books/' + id + '~' + year
      );
      const readPrefix = (col, prefix, fields) =>
        request('post', ':runQuery', {
          structuredQuery: {
            from: [{ collectionId: collectionId(col) }],
            ...prefixQuery(col, prefix, fields)
          }
        });
      const requests = [
        request('post', ':runQuery', {
          structuredQuery: {
            from: [{ collectionId: collectionId('entries') }],
            ...prefixQuery(
              'entries',
              id + '~' + start,
              ['date', 'fields', 'earn', 'updated', 'version', 'sources', 'allocationVerified'],
              id + '~' + end
            )
          }
        }),
        request('post', ':batchGet', {
          documents: [...books, ...(withAccess ? ['config/roster', 'config/policy'] : [])].map(
            (p) => root + '/' + physical(p)
          )
        }),
        readPrefix('books', id + '~', ['fy'])
      ];
      const [entries, docs, years] = UrlFetchApp.fetchAll(requests).map((res, i) =>
        unpack(res, requests[i].method, false)
      );
      const records = Object.fromEntries(
        docs
          .filter((r) => r.found)
          .map((r) => {
            const record = row(r.found);
            return [record.path, record];
          })
      );
      return {
        records,
        entries: entries.filter((x) => x.document).map((x) => row(x.document)),
        book: records['books/' + id + '~' + fy] || null,
        years: years.filter((x) => x.document).map((x) => row(x.document).value.fy)
      };
    },
    where(col, field, value, limit) {
      return query(col, {
        where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: wire_(value) } },
        limit: limit || 200
      });
    },
    balanceBooks(employeeIds) {
      const rows = [];
      for (let i = 0; i < employeeIds.length; i += 30) {
        rows.push(
          ...query('books', {
            select: {
              fields: ['employee', 'fy', 'events', 'adjustments'].map((fieldPath) => ({ fieldPath }))
            },
            where: {
              fieldFilter: {
                field: { fieldPath: 'employee' },
                op: 'IN',
                value: wire_(employeeIds.slice(i, i + 30))
              }
            }
          })
        );
      }
      return rows;
    },
    recent(col, field, limit, cursor) {
      return query(col, {
        orderBy: [
          { field: { fieldPath: field }, direction: 'DESCENDING' },
          { field: { fieldPath: '__name__' }, direction: 'DESCENDING' }
        ],
        limit,
        ...(cursor
          ? {
              startAt: {
                values: [
                  wire_(cursor.created),
                  { referenceValue: root + '/' + physical(col + '/' + cursor.id) }
                ],
                before: false
              }
            }
          : {})
      });
    },
    page(col, token, readTime, limit) {
      const size = limit || 100;
      const page = query(
        col,
        {
          orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
          limit: size + 1,
          ...(token
            ? { startAt: { values: [{ referenceValue: root + '/' + physical(token) }], before: false } }
            : {})
        },
        readTime
      );
      const rows = page.slice(0, size);
      return { rows, next: page.length > size ? rows[size - 1].path : '' };
    },
    snapshotTime() {
      const r = send('post', ':runQuery', {
        structuredQuery: { from: [{ collectionId: collectionId('config') }], limit: 1 }
      });
      // Snapshot reads accept at most microsecond precision.
      return r[r.length - 1].readTime.replace(/(\.\d{6})\d+(?=Z$)/, '$1');
    },
    remove(rows) {
      if (rows.length)
        send('post', ':commit', {
          writes: rows.map((r) => ({
            delete: root + '/' + physical(r.path),
            currentDocument: { updateTime: r.token }
          }))
        });
    },
    commit(writes) {
      if (!writes.length) return;
      if (writes.length > 500) problem_('invalid', 'This operation exceeds one database transaction.');
      send('post', ':commit', {
        writes: writes.map((w) => ({
          update: { name: root + '/' + physical(w.path), fields: wire_(w.value).mapValue.fields },
          currentDocument: w.token ? { updateTime: w.token } : { exists: false }
        }))
      });
    }
  };
}
