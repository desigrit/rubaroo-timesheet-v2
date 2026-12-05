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
function firestore_(project) {
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project || ''))
    problem_('setup', 'Configure the Rubaroo Google Cloud project.');
  const root = 'projects/' + project + '/databases/(default)/documents',
    api = 'https://firestore.googleapis.com/v1/' + root;
  function request(method, suffix, body) {
    const op = {
      url: api + suffix,
      method,
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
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
      path: d.name.slice(root.length + 1),
      token: d.updateTime,
      value: unwire_({ mapValue: { fields: d.fields || {} } })
    };
  }
  function query(collection, extra, readTime) {
    return send('post', ':runQuery', {
      structuredQuery: { from: [{ collectionId: collection }], ...extra },
      ...(readTime ? { readTime } : {})
    })
      .filter((item) => item.document)
      .map((item) => row(item.document));
  }
  function prefixQuery(col, prefix, fields) {
    const field = { fieldPath: '__name__' },
      first = root + '/' + col + '/' + prefix;
    return {
      ...(fields ? { select: { fields: fields.map((fieldPath) => ({ fieldPath })) } } : {}),
      orderBy: [{ field, direction: 'ASCENDING' }],
      startAt: { values: [{ referenceValue: first }], before: true },
      endAt: { values: [{ referenceValue: first + '\uf8ff' }], before: false }
    };
  }
  return {
    get(path) {
      const d = send('get', '/' + path.split('/').map(encodeURIComponent).join('/'), null, true);
      return d ? row(d) : null;
    },
    many(paths) {
      if (!paths.length) return {};
      return Object.fromEntries(
        send('post', ':batchGet', { documents: paths.map((p) => root + '/' + p) })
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
    calendarMonth(id, month, fy) {
      const readPrefix = (col, prefix, fields) =>
        request('post', ':runQuery', {
          structuredQuery: { from: [{ collectionId: col }], ...prefixQuery(col, prefix, fields) }
        });
      const requests = [
        readPrefix('entries', id + '~' + month),
        request('get', '/books/' + encodeURIComponent(id + '~' + fy)),
        readPrefix('books', id + '~', ['fy'])
      ];
      const [entries, book, years] = UrlFetchApp.fetchAll(requests).map((res, i) =>
        unpack(res, requests[i].method, i === 1)
      );
      return {
        entries: entries.filter((x) => x.document).map((x) => row(x.document)),
        book: book ? row(book) : null,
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
    recent(col, field, limit) {
      return query(col, { orderBy: [{ field: { fieldPath: field }, direction: 'DESCENDING' }], limit });
    },
    page(col, token, readTime, limit) {
      const size = limit || 100;
      const page = query(
        col,
        {
          orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
          limit: size + 1,
          ...(token
            ? { startAt: { values: [{ referenceValue: root + '/' + token }], before: false } }
            : {})
        },
        readTime
      );
      const rows = page.slice(0, size);
      return { rows, next: page.length > size ? rows[size - 1].path : '' };
    },
    snapshotTime() {
      const r = send('post', ':runQuery', {
        structuredQuery: { from: [{ collectionId: 'config' }], limit: 1 }
      });
      // Snapshot reads accept at most microsecond precision.
      return r[r.length - 1].readTime.replace(/(\.\d{6})\d+(?=Z$)/, '$1');
    },
    commit(writes) {
      if (!writes.length) return;
      if (writes.length > 500) problem_('invalid', 'This operation exceeds one database transaction.');
      send('post', ':commit', {
        writes: writes.map((w) => ({
          update: { name: root + '/' + w.path, fields: wire_(w.value).mapValue.fields },
          currentDocument: w.token ? { updateTime: w.token } : { exists: false }
        }))
      });
    }
  };
}
