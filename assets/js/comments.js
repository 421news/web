// Custom comments UI for 421.news (replaces Ghost comments-ui iframe)
(function () {
  var container = document.querySelector('.post-comments[data-post-id]');
  if (!container) return;

  var postId = container.getAttribute('data-post-id');
  var commentsEnabled = container.getAttribute('data-comments-enabled') || 'paid';
  if (!postId) return;

  var ARCHIMAGO_UUIDS = { '93ff5ef7-b45c-4bcf-8bd5-58cea146b410': 1 };
  // Badge WIZARD = solo miembros con label `equipo` (la Members API no expone labels).
  // Al sumar/sacar a alguien del equipo, actualizar esta lista con su uuid.
  var EQUIPO_UUIDS = {
    '43925f81-6128-4ac4-8ed7-0a4d7e46b010': 1, '800012f1-6923-42d8-86a2-a60ad8a10dc9': 1,
    '83bad802-033f-4361-b391-d4f28dba6ce3': 1, '71d3bef2-a5f7-44e7-b20e-7c662ad688e3': 1,
    '8fb668c8-2eb2-4896-a550-8d847a8ae8bd': 1, '91d4681c-b4fa-48eb-be8d-28f60043769b': 1,
    '7a712ef8-1f1b-40c4-ae6d-ddb7467d695f': 1, '8d7a16fb-4d11-4113-b332-a1feaf10e40a': 1,
    '93ff5ef7-b45c-4bcf-8bd5-58cea146b410': 1
  };

  var langMatch = location.pathname.match(/^\/([a-z]{2})\//);
  var lang = langMatch ? langMatch[1] : 'es';

  var i18n = {
    es: {
      title: 'Comentarios', placeholder: 'Dejá tu comentario...',
      reply: 'Responder', edit: 'Editar', delete: 'Eliminar',
      save: 'Publicar', cancel: 'Cancelar', saving: 'Publicando...',
      edited: 'editado', deleted: 'Este comentario fue eliminado.',
      login: 'Iniciá sesión para comentar',
      paidOnly: 'Los comentarios son exclusivos para suscriptores.',
      become: 'Suscribite', noComments: 'Sé el primero en comentar.', badge: 'SUSCRIPTOR',
      confirmDelete: '¿Eliminar este comentario?', loadMore: 'Cargar más',
      ago: { s: 'hace un momento', m: 'hace 1 min', mm: 'hace %d min', h: 'hace 1 hora', hh: 'hace %d horas', d: 'hace 1 día', dd: 'hace %d días' }
    },
    en: {
      title: 'Comments', placeholder: 'Leave a comment...',
      reply: 'Reply', edit: 'Edit', delete: 'Delete',
      save: 'Post', cancel: 'Cancel', saving: 'Posting...',
      edited: 'edited', deleted: 'This comment has been removed.',
      login: 'Sign in to comment',
      paidOnly: 'Comments are exclusive to subscribers.',
      become: 'Subscribe', noComments: 'Be the first to comment.', badge: 'SUBSCRIBER',
      confirmDelete: 'Delete this comment?', loadMore: 'Load more',
      ago: { s: 'just now', m: '1 min ago', mm: '%d min ago', h: '1 hour ago', hh: '%d hours ago', d: '1 day ago', dd: '%d days ago' }
    }
  };
  var t = i18n[lang] || i18n.es;
  var subscribePath = lang === 'en' ? '/en/subscribe/' : '/es/suscribite/';

  var member = null;
  var comments = [];
  var pagination = null;

  function timeAgo(dateStr) {
    var diff = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
    if (diff < 60) return t.ago.s;
    var mins = Math.floor(diff / 60);
    if (mins < 60) return mins === 1 ? t.ago.m : t.ago.mm.replace('%d', mins);
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs === 1 ? t.ago.h : t.ago.hh.replace('%d', hrs);
    var days = Math.floor(hrs / 24);
    if (days <= 30) return days === 1 ? t.ago.d : t.ago.dd.replace('%d', days);
    return new Date(dateStr).toLocaleDateString(lang === 'en' ? 'en-US' : 'es-AR', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function esc(s) { var d = document.createElement('div'); d.textContent = s; return d.innerHTML; }

  function initials(name) {
    return (name || '?').split(' ').map(function (w) { return w[0]; }).join('').toUpperCase().slice(0, 2);
  }

  function avatarColor(name) {
    var h = 0;
    for (var i = 0; i < (name || '').length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
    var colors = ['#e8a87c', '#a8d8ea', '#c3aed6', '#d4a5a5', '#95e1d3', '#f38181', '#aa96da', '#fcbad3', '#a1c4fd', '#fbc2eb'];
    return colors[Math.abs(h) % colors.length];
  }

  function renderAvatar(m) {
    if (m && m.avatar_image) return '<img class="c421-avatar" src="' + esc(m.avatar_image) + '" alt="">';
    var name = m ? m.name : '?';
    return '<div class="c421-avatar c421-avatar-initials" style="background:' + avatarColor(name) + '">' + esc(initials(name)) + '</div>';
  }

  function renderComment(c, isReply) {
    if (c.status === 'deleted') {
      var hasReplies = c.replies && c.replies.length;
      if (!hasReplies) return '';
      var repliesHtml = '<div class="c421-replies">' + c.replies.map(function (r) { return renderComment(r, true); }).join('') + '</div>';
      return '<div class="c421-comment c421-deleted" data-id="' + c.id + '">' +
        '<div class="c421-avatar c421-avatar-initials" style="background:#555">?</div>' +
        '<div class="c421-body"><p class="c421-text" style="opacity:0.35;font-style:italic">' + t.deleted + '</p></div>' +
      '</div>' + repliesHtml;
    }

    var isOwn = member && member.uuid === c.member.uuid;
    var isPaid = commentsEnabled === 'paid';
    var replies = '';
    if (c.replies && c.replies.length && !isReply) {
      replies = '<div class="c421-replies">' + c.replies.map(function (r) { return renderComment(r, true); }).join('') + '</div>';
    }

    var actions = '<div class="c421-actions">';
    if (member) {
      actions += '<button class="c421-action" data-action="like" data-id="' + c.id + '" data-liked="' + (c.liked ? '1' : '0') + '">' +
        '<svg viewBox="0 0 24 24" fill="' + (c.liked ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>' +
        (c.count && c.count.likes ? '<span class="c421-like-count">' + c.count.likes + '</span>' : '') +
        '</button>';
      if (!isReply) {
        actions += '<button class="c421-action" data-action="reply" data-id="' + c.id + '">' + t.reply + '</button>';
      }
    }
    if (isOwn) {
      actions += '<button class="c421-action" data-action="edit" data-id="' + c.id + '">' + t.edit + '</button>';
      actions += '<button class="c421-action" data-action="delete" data-id="' + c.id + '">' + t.delete + '</button>';
    }
    actions += '</div>';

    var edited = c.edited_at ? ' <span class="c421-edited">(' + t.edited + ')</span>' : '';

    return '<div class="c421-comment' + (isReply ? ' c421-is-reply' : '') + '" data-id="' + c.id + '">' +
      renderAvatar(c.member) +
      '<div class="c421-body">' +
        '<div class="c421-header">' +
          '<span class="c421-author">' + esc(c.member.name || 'Anónimo') + '</span>' +
          (isPaid ? (ARCHIMAGO_UUIDS[c.member.uuid] ? '<span class="c421-badge c421-badge-archimago">ARCHIMAGO</span>' : EQUIPO_UUIDS[c.member.uuid] ? '<span class="c421-badge">WIZARD</span>' : '<span class="c421-badge">' + t.badge + '</span>') : '') +
          '<span class="c421-time">' + timeAgo(c.created_at) + edited + '</span>' +
        '</div>' +
        '<div class="c421-text">' + c.html + '</div>' +
        actions +
        '<div class="c421-reply-box" data-parent="' + c.id + '" style="display:none;"></div>' +
      '</div>' +
    '</div>' + replies;
  }

  function renderCompose(parentId) {
    if (!member) return '';
    return '<div class="c421-compose" data-parent="' + (parentId || '') + '">' +
      renderAvatar(member) +
      '<div class="c421-compose-wrap">' +
        '<textarea class="c421-input" placeholder="' + esc(t.placeholder) + '" rows="1"></textarea>' +
        '<div class="c421-compose-actions" style="display:none;">' +
          '<button class="c421-btn-cancel">' + t.cancel + '</button>' +
          '<button class="c421-btn-submit">' + t.save + '</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function render() {
    var total = 0;
    comments.forEach(function (c) { if (c.status !== 'deleted') total++; total += (c.replies || []).filter(function (r) { return r.status !== 'deleted'; }).length; });
    var countText = total > 0 ? ' <span class="c421-count">(' + total + ')</span>' : '';
    var html = '<h2 class="c421-title">' + t.title + countText + '</h2>';

    if (!member && commentsEnabled === 'paid') {
      html += '<div class="c421-gate"><p>' + t.paidOnly + '</p><a href="' + subscribePath + '" class="c421-gate-btn">' + t.become + '</a></div>';
    } else if (!member) {
      html += '<div class="c421-gate"><p>' + t.login + '</p><button class="c421-gate-btn" onclick="if(window.acceso421)window.acceso421.abrir(\'signin\');else window.location.hash=\'#/portal/signin\'">' + t.login + '</button></div>';
    // `comped` cuenta como pago: 216 de los 225 que pagan lo hacen por MercadoPago
    // y en Ghost figuran comped, no paid. Misma red de seguridad que revista.js:313.
    } else if (commentsEnabled === 'paid' && member.status !== 'paid' && member.status !== 'comped') {
      html += '<div class="c421-gate"><p>' + t.paidOnly + '</p><a href="' + subscribePath + '" class="c421-gate-btn">' + t.become + '</a></div>';
    } else {
      html += renderCompose();
    }

    if (comments.length === 0) {
      html += '<p class="c421-empty">' + t.noComments + '</p>';
    } else {
      html += '<div class="c421-list">' + comments.map(function (c) { return renderComment(c, false); }).join('') + '</div>';
    }

    if (pagination && pagination.next) {
      html += '<button class="c421-load-more">' + t.loadMore + '</button>';
    }

    container.innerHTML = html;
  }

  function findComment(id) {
    for (var i = 0; i < comments.length; i++) {
      if (comments[i].id === id) return comments[i];
      var reps = comments[i].replies || [];
      for (var j = 0; j < reps.length; j++) if (reps[j].id === id) return reps[j];
    }
    return null;
  }

  function removeComment(id) {
    for (var i = 0; i < comments.length; i++) {
      if (comments[i].id === id) { comments.splice(i, 1); return; }
      var reps = comments[i].replies || [];
      for (var j = 0; j < reps.length; j++) {
        if (reps[j].id === id) { reps.splice(j, 1); return; }
      }
    }
  }

  function textToHtml(text) { return '<p>' + esc(text).replace(/\n/g, '</p><p>') + '</p>'; }

  // Single event delegation handler — no re-binding needed
  container.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-action]');
    if (btn) {
      var action = btn.getAttribute('data-action');
      var id = btn.getAttribute('data-id');

      if (action === 'like') {
        if (!member) return;
        var c = findComment(id);
        if (!c) return;
        var wasLiked = !!c.liked;
        c.liked = !wasLiked;
        c.count = c.count || { likes: 0 };
        c.count.likes = Math.max(0, (c.count.likes || 0) + (wasLiked ? -1 : 1));
        render();
        apiCall(wasLiked ? 'DELETE' : 'POST', 'comments/' + id + '/like').catch(function () {
          c.liked = wasLiked;
          c.count.likes = Math.max(0, (c.count.likes || 0) + (wasLiked ? 1 : -1));
          render();
        });

      } else if (action === 'reply') {
        var box = container.querySelector('.c421-reply-box[data-parent="' + id + '"]');
        if (!box) return;
        if (box.style.display === 'none') {
          box.style.display = 'block';
          box.innerHTML = renderCompose(id);
          box.querySelector('.c421-input').focus();
        } else {
          box.style.display = 'none';
          box.innerHTML = '';
        }

      } else if (action === 'edit') {
        var commentEl = btn.closest('.c421-comment');
        var textEl = commentEl.querySelector('.c421-text');
        var actionsEl = commentEl.querySelector('.c421-actions');
        var currentText = textEl.textContent.trim();
        textEl.innerHTML = '<textarea class="c421-input c421-edit-input" rows="2">' + esc(currentText) + '</textarea>' +
          '<div class="c421-compose-actions" style="display:flex">' +
            '<button class="c421-btn-cancel-edit">' + t.cancel + '</button>' +
            '<button class="c421-btn-save-edit" data-id="' + id + '">' + t.save + '</button>' +
          '</div>';
        actionsEl.style.display = 'none';
        var editInput = textEl.querySelector('.c421-edit-input');
        editInput.style.height = editInput.scrollHeight + 'px';
        editInput.focus();

      } else if (action === 'delete') {
        if (!confirm(t.confirmDelete)) return;
        var del = findComment(id);
        if (!del) return;
        var prevStatus = del.status;
        del.status = 'deleted';
        render();
        fetch('https://webhook-hreflang.onrender.com/api/comments/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ comment_id: id, member_uuid: member.uuid })
        }).then(function (r) { return r.json(); })
          .then(function (data) { if (!data.success) throw new Error('delete failed'); })
          .catch(function () { del.status = prevStatus; render(); });
      }
      return;
    }

    // Save edit
    var saveBtn = e.target.closest('.c421-btn-save-edit');
    if (saveBtn) {
      var editId = saveBtn.getAttribute('data-id');
      var textarea = saveBtn.closest('.c421-text').querySelector('.c421-edit-input');
      var newText = textarea.value.trim();
      if (!newText) return;
      var editC = findComment(editId);
      if (!editC) return;
      var prevHtml = editC.html;
      var prevEditedAt = editC.edited_at;
      editC.html = textToHtml(newText);
      editC.edited_at = new Date().toISOString();
      render();
      apiCall('PUT', 'comments/' + editId, {
        comments: [{ html: editC.html }]
      }).catch(function () {
        editC.html = prevHtml;
        editC.edited_at = prevEditedAt;
        render();
      });
      return;
    }

    // Cancel edit
    if (e.target.closest('.c421-btn-cancel-edit')) {
      render();
      return;
    }

    // Submit comment
    var submitBtn = e.target.closest('.c421-btn-submit');
    if (submitBtn) {
      var compose = submitBtn.closest('.c421-compose');
      var input = compose.querySelector('.c421-input');
      var text = input.value.trim();
      if (!text) return;
      var parentId = compose.getAttribute('data-parent') || null;
      var tempId = 'temp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
      var optimistic = {
        id: tempId,
        member: { uuid: member.uuid, name: member.name, avatar_image: member.avatar_image },
        html: textToHtml(text),
        status: 'published',
        created_at: new Date().toISOString(),
        count: { likes: 0 },
        liked: false,
        replies: [],
        _pending: true
      };
      if (parentId) {
        var parent = findComment(parentId);
        if (parent) { parent.replies = parent.replies || []; parent.replies.push(optimistic); }
      } else {
        comments.unshift(optimistic);
      }
      render();
      var body = { comments: [{ html: optimistic.html, post_id: postId }] };
      if (parentId) body.comments[0].parent_id = parentId;
      apiCall('POST', 'comments', body)
        .then(function (data) {
          var saved = data && data.comments && data.comments[0];
          if (saved) {
            for (var k in saved) if (Object.prototype.hasOwnProperty.call(saved, k)) optimistic[k] = saved[k];
            optimistic.replies = optimistic.replies || [];
            delete optimistic._pending;
          }
        })
        .catch(function () {
          removeComment(tempId);
          render();
          alert(lang === 'en' ? 'Could not post comment. Try again.' : 'No se pudo publicar el comentario. Intentá de nuevo.');
        });
      return;
    }

    // Cancel compose
    var cancelBtn = e.target.closest('.c421-btn-cancel');
    if (cancelBtn) {
      var compose = cancelBtn.closest('.c421-compose');
      var parentId = compose.getAttribute('data-parent');
      if (parentId) {
        var box = compose.closest('.c421-reply-box');
        if (box) { box.style.display = 'none'; box.innerHTML = ''; }
      } else {
        var inp = compose.querySelector('.c421-input');
        inp.value = '';
        inp.style.height = 'auto';
        compose.querySelector('.c421-compose-actions').style.display = 'none';
      }
      return;
    }
  });

  // Auto-grow textareas
  container.addEventListener('input', function (e) {
    if (e.target.matches('.c421-input')) {
      e.target.style.height = 'auto';
      e.target.style.height = e.target.scrollHeight + 'px';
    }
  });

  // Show compose actions on focus
  container.addEventListener('focusin', function (e) {
    if (e.target.matches('.c421-input')) {
      var actions = e.target.closest('.c421-compose');
      if (actions) {
        var btns = actions.querySelector('.c421-compose-actions');
        if (btns) btns.style.display = 'flex';
      }
    }
  });

  // API
  function apiCall(method, path, body) {
    var opts = { method: method, credentials: 'same-origin', headers: {} };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch('/members/api/' + path, opts).then(function (r) {
      if (!r.ok) throw new Error('API ' + r.status);
      if (r.status === 204) return {};
      return r.json();
    });
  }

  function reload() {
    return apiCall('GET', 'comments/?filter=post_id:' + postId + '&limit=20&order=created_at%20desc')
      .then(function (data) {
        comments = data.comments || [];
        pagination = data.meta ? data.meta.pagination : null;
        render();
      });
  }

  // Init — fetch member + comments in parallel
  function init() {
    container.innerHTML = '<p class="c421-loading">...</p>';
    var memberPromise = fetch('/members/api/member/', { credentials: 'same-origin' })
      .then(function (r) { return (!r.ok || r.status === 204) ? null : r.json(); })
      .then(function (m) {
        if (m && m.email) {
          member = m;
          if (m.paid === true) member.status = 'paid';
          else if (m.subscriptions && m.subscriptions.length) member.status = 'paid';
          else if (!member.status) member.status = 'free';
          // Plan Apoyo (US$3): paga, pero no incluye comentar.
          if ((m.subscriptions || []).length > 0 && m.subscriptions.every(function (s) { return s.tier && s.tier.slug === 'apoyo'; })) member.status = 'apoyo';
        }
      })
      .catch(function () {});
    var commentsPromise = apiCall('GET', 'comments/?filter=post_id:' + postId + '&limit=20&order=created_at%20desc')
      .then(function (data) {
        comments = data.comments || [];
        pagination = data.meta ? data.meta.pagination : null;
      })
      .catch(function () {});
    Promise.all([memberPromise, commentsPromise]).then(render);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
