(function () {
  const client = window.appSupabase;
  const form = document.getElementById('postForm');
  const postsContainer = document.getElementById('posts');
  const status = document.getElementById('sharedFeedStatus');
  const titleInput = document.getElementById('title');
  const contentInput = document.getElementById('content');
  const feelingInput = document.getElementById('feeling');
  const imageUpload = document.getElementById('imageUpload');
  const preview = document.getElementById('preview');
  const moodChoices = document.querySelectorAll('.mood-choice');
  const emojiChoices = ['❤️', '😂', '😮', '😢'];
  let user = null;
  let username = 'Guest';
  let posts = [];
  let refreshing = false;

  function setStatus(message) {
    if (status) status.textContent = message || '';
  }

  function addText(parent, tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = value || '';
    parent.appendChild(element);
    return element;
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'Time unknown' : date.toLocaleString();
  }

  moodChoices.forEach(function (choice) {
    choice.addEventListener('click', function () {
      const selected = feelingInput.value === choice.dataset.mood ? '' : choice.dataset.mood;
      feelingInput.value = selected;
      moodChoices.forEach(function (item) {
        item.setAttribute('aria-pressed', String(item.dataset.mood === selected));
      });
    });
  });

  imageUpload.addEventListener('change', function () {
    const file = imageUpload.files && imageUpload.files[0];
    if (!file) {
      preview.src = '#';
      preview.style.display = 'none';
      return;
    }
    const reader = new FileReader();
    reader.onload = function (event) {
      preview.src = event.target.result;
      preview.style.display = 'block';
    };
    reader.onerror = function () {
      setStatus('Could not read that image. Try another file.');
    };
    reader.readAsDataURL(file);
  });

  async function getUsernames(ids) {
    const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
    if (!uniqueIds.length) return {};
    const { data, error } = await client.from('profiles').select('id, username').in('id', uniqueIds);
    if (error) throw error;
    return Object.fromEntries((data || []).map(function (profile) {
      return [profile.id, profile.username];
    }));
  }

  async function loadPosts() {
    if (refreshing) return;
    refreshing = true;
    try {
      const { data: postRows, error: postError } = await client
        .from('posts').select('*').order('created_at', { ascending: false });
      if (postError) throw postError;

      const rows = postRows || [];
      const postIds = rows.map(function (post) { return post.id; });
      const userIds = rows.map(function (post) { return post.author_id; });
      let commentRows = [];
      let reactionRows = [];
      if (postIds.length) {
        const results = await Promise.all([
          client.from('comments').select('*').in('post_id', postIds).order('created_at'),
          client.from('post_reactions').select('*').in('post_id', postIds)
        ]);
        if (results[0].error) throw results[0].error;
        if (results[1].error) throw results[1].error;
        commentRows = results[0].data || [];
        reactionRows = results[1].data || [];
        commentRows.forEach(function (comment) { userIds.push(comment.author_id); });
        reactionRows.forEach(function (reaction) { userIds.push(reaction.user_id); });
      }
      const names = await getUsernames(userIds);
      posts = rows.map(function (post) {
        return {
          ...post,
          author_name: names[post.author_id] || 'Unknown',
          comments: commentRows.filter(function (comment) { return comment.post_id === post.id; }).map(function (comment) {
            return { ...comment, author_name: names[comment.author_id] || 'Guest' };
          }),
          reactions: reactionRows.filter(function (reaction) { return reaction.post_id === post.id; })
        };
      });
      renderPosts();
      setStatus('');
    } catch (error) {
      setStatus('Could not load shared posts: ' + (error.message || 'Check your Supabase tables and policies.'));
    } finally {
      refreshing = false;
    }
  }

  async function updateReaction(post, kind, value) {
    if (!user) {
      setStatus('Log in to react to posts.');
      return;
    }
    const query = client.from('post_reactions').select('id, value')
      .eq('post_id', post.id).eq('user_id', user.id).eq('kind', kind);
    const { data: existing, error: lookupError } = kind === 'emoji'
      ? await query.eq('value', value).maybeSingle()
      : await query.maybeSingle();
    if (lookupError) {
      setStatus(lookupError.message);
      return;
    }

    let result;
    if (existing && (kind === 'emoji' || existing.value === value)) {
      result = await client.from('post_reactions').delete().eq('id', existing.id);
    } else if (existing) {
      result = await client.from('post_reactions').update({ value: value }).eq('id', existing.id);
    } else {
      result = await client.from('post_reactions').insert({
        post_id: post.id, user_id: user.id, kind: kind, value: value
      });
    }
    if (result.error) setStatus(result.error.message);
    else await loadPosts();
  }

  function renderPosts() {
    postsContainer.replaceChildren();
    if (!posts.length) {
      addText(postsContainer, 'p', 'post', 'No posts yet. Be the first to share something!');
      return;
    }

    posts.forEach(function (post) {
      const card = document.createElement('article');
      card.className = 'post';
      addText(card, 'h2', 'post-title', post.title);
      addText(card, 'div', 'post-content', post.content);
      if (post.feeling) addText(card, 'div', 'post-feeling', 'Feeling ' + post.feeling);
      const author = addText(card, 'div', 'post-author', 'Posted by ' + post.author_name + ' · ' + formatDate(post.created_at));
      const profileLink = document.createElement('a');
      profileLink.href = 'Profile.html?user=' + encodeURIComponent(post.author_name);
      profileLink.textContent = post.author_name;
      author.textContent = 'Posted by ';
      author.append(profileLink, document.createTextNode(' · ' + formatDate(post.created_at)));

      if (post.image_url) {
        const image = document.createElement('img');
        image.src = post.image_url;
        image.alt = 'Post image';
        card.appendChild(image);
      }

      const bar = document.createElement('div');
      bar.className = 'post-reactions';
      const reactions = post.reactions || [];
      const addReaction = function (label, kind, value, className) {
        const matching = reactions.filter(function (item) {
          return item.kind === kind && item.value === value;
        });
        const button = document.createElement('button');
        button.type = 'button';
        button.className = className || '';
        button.textContent = label + (matching.length ? ' ' + matching.length : '');
        const selected = matching.some(function (item) { return item.user_id === (user && user.id); });
        button.setAttribute('aria-pressed', String(selected));
        button.addEventListener('click', function () { updateReaction(post, kind, value); });
        bar.appendChild(button);
      };
      addReaction('👍 Like', 'vote', 'like');
      addReaction('👎 Dislike', 'vote', 'dislike');
      emojiChoices.forEach(function (emoji) { addReaction(emoji, 'emoji', emoji, 'post-reaction-emoji'); });
      card.appendChild(bar);

      const commentsSection = document.createElement('section');
      commentsSection.className = 'post-comments';
      addText(commentsSection, 'strong', '', 'Comments');
      (post.comments || []).forEach(function (comment) {
        const commentCard = document.createElement('article');
        commentCard.className = 'post-comment';
        addText(commentCard, 'div', '', comment.content);
        addText(commentCard, 'div', 'post-comment-meta', comment.author_name + ' · ' + formatDate(comment.created_at));
        commentsSection.appendChild(commentCard);
      });

      if (user) {
        const commentForm = document.createElement('form');
        commentForm.className = 'post-comment-form';
        const input = document.createElement('textarea');
        input.maxLength = 1000;
        input.required = true;
        input.placeholder = 'Write a comment...';
        input.setAttribute('aria-label', 'Comment on ' + post.title);
        const button = document.createElement('button');
        button.type = 'submit';
        button.textContent = 'Comment';
        commentForm.append(input, button);
        commentForm.addEventListener('submit', async function (event) {
          event.preventDefault();
          const text = input.value.trim();
          if (!text) return;
          const { error } = await client.from('comments').insert({
            post_id: post.id, author_id: user.id, content: text
          });
          if (error) setStatus(error.message);
          else await loadPosts();
        });
        commentsSection.appendChild(commentForm);
      }
      card.appendChild(commentsSection);

      if (user && post.author_id === user.id) {
        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'delete-post';
        deleteButton.textContent = 'Delete post';
        deleteButton.addEventListener('click', async function () {
          const { error } = await client.from('posts').delete().eq('id', post.id);
          if (error) setStatus(error.message);
          else await loadPosts();
        });
        card.appendChild(deleteButton);
      }
      postsContainer.appendChild(card);
    });
  }

  async function start() {
    postsContainer.replaceChildren();
    if (!client) {
      setStatus('Supabase did not connect. Check the client setup.');
      return;
    }
    const { data, error } = await client.auth.getUser();
    if (error) {
      setStatus('Could not verify your account: ' + error.message);
      return;
    }
    user = data.user;
    if (user) {
      const { data: profile } = await client.from('profiles').select('username').eq('id', user.id).maybeSingle();
      username = profile && profile.username ? profile.username : 'Member';
    }

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!user) {
        setStatus('Please log in before creating a post.');
        return;
      }
      const title = titleInput.value.trim();
      const content = contentInput.value.trim();
      if (!title || !content) return;
      const submitButton = form.querySelector('[type="submit"]');
      if (submitButton) submitButton.disabled = true;
      try {
        const { error: createError } = await client.from('posts').insert({
          author_id: user.id,
          title: title,
          content: content,
          feeling: feelingInput.value || '',
          image_url: imageUpload.files.length ? preview.src : ''
        });
        if (createError) {
          setStatus('Could not publish your post: ' + createError.message);
          return;
        }
        form.reset();
        moodChoices.forEach(function (choice) { choice.setAttribute('aria-pressed', 'false'); });
        preview.src = '#';
        preview.style.display = 'none';
        setStatus('Your post is shared.');
        await loadPosts();
      } catch (error) {
        setStatus('Could not publish your post: ' + (error.message || 'Check your connection and Supabase policies.'));
      } finally {
        if (submitButton) submitButton.disabled = false;
      }
    }, true);

    await loadPosts();
    client.channel('shared-post-feed')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'posts' }, loadPosts)
      .subscribe();
  }

  start().catch(function (error) {
    setStatus('Could not connect to the posts service: ' + (error.message || 'Unknown error.'));
  });
})();

