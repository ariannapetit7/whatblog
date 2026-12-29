(function () {
  const client = window.appSupabase;
  const page = location.pathname.split('/').pop().toLowerCase();
  const message = document.getElementById('page-message') || document.getElementById('events-message') || document.getElementById('profile-message');

  function say(text) {
    if (message) message.textContent = text || '';
  }
  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = text;
    return element;
  }
  function friendlyError(error) {
    return error && error.message ? error.message : 'Unexpected Supabase error.';
  }
  async function getUser() {
    if (!client) throw new Error('Supabase client did not load. Check the Supabase scripts on this page.');
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    return data.user;
  }
  async function getProfile(id) {
    const { data, error } = await client.from('profiles').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  }
  async function start() {
    try {
      if (!client) throw new Error('Supabase client did not load.');
      if (page === 'profile.html') await profilePage();
      if (page === 'friends.html') await friendsPage();
      if (page === 'events.html') await eventsPage();
      if (page === 'quotes.html') await quotesPage();
    } catch (error) {
      say('Supabase: ' + friendlyError(error));
    }
  }

  async function profilePage() {
    const user = await getUser();
    const requested = new URLSearchParams(location.search).get('user');
    let query = client.from('profiles').select('*');
    if (requested) query = query.ilike('username', requested);
    else if (user) query = query.eq('id', user.id);
    else {
      say('Log in to view your profile, or open a public profile from a post.');
      return;
    }
    const { data: profile, error } = await query.maybeSingle();
    if (error) throw error;
    if (!profile) {
      say('Profile not found. If this account existed before the Supabase setup was run, rerun the updated setup SQL.');
      return;
    }

    const heading = document.getElementById('profile-heading');
    const editor = document.getElementById('profile-editor');
    const htmlInput = document.getElementById('profile-html');
    const cssInput = document.getElementById('profile-css');
    const preview = document.getElementById('profile-preview');
    const canEdit = Boolean(user && user.id === profile.id);
    heading.textContent = profile.username + "'s profile";
    editor.hidden = !canEdit;
    htmlInput.value = profile.profile_html || '<h2>Hello!</h2>\n<p>Welcome to my profile.</p>';
    cssInput.value = profile.profile_css || 'body { font-family: Arial, sans-serif; padding: 20px; background: lavender; color: midnightblue; }';

    function updatePreview() {
      preview.srcdoc = '<!DOCTYPE html><html><head><meta charset="UTF-8"><style>' +
        cssInput.value + '</style></head><body>' + htmlInput.value + '</body></html>';
    }
    updatePreview();
    htmlInput.addEventListener('input', updatePreview);
    cssInput.addEventListener('input', updatePreview);
    if (canEdit) {
      document.getElementById('save-profile').addEventListener('click', async function () {
        say('Saving profile…');
        const { error: saveError } = await client.from('profiles').update({
          profile_html: htmlInput.value,
          profile_css: cssInput.value
        }).eq('id', user.id);
        say(saveError ? 'Could not save profile: ' + friendlyError(saveError) : 'Your profile has been saved to Supabase.');
      });
    }
  }

  async function friendsPage() {
    const user = await getUser();
    const form = document.getElementById('friend-form');
    const signIn = document.getElementById('sign-in-note');
    const list = document.getElementById('friends-list');
    const chatHeading = document.getElementById('chat-heading');
    const messages = document.getElementById('messages');
    const messageForm = document.getElementById('message-form');
    const messageInput = document.getElementById('message-input');
    const friends = [];
    let selected = null;

    if (!user) {
      signIn.textContent = 'Log in to add friends and chat.';
      form.hidden = true;
      messageForm.hidden = true;
      list.textContent = 'Log in to view your friends.';
      return;
    }
    const ownProfile = await getProfile(user.id);
    signIn.textContent = 'Signed in as ' + (ownProfile ? ownProfile.username : 'your account') + '.';

    async function renderChat() {
      messages.replaceChildren();
      if (!selected) {
        chatHeading.textContent = 'Choose a friend to chat';
        messageForm.hidden = true;
        return;
      }
      chatHeading.textContent = 'Chat with ' + selected.username;
      messageForm.hidden = false;
      const filter = 'and(sender_id.eq.' + user.id + ',recipient_id.eq.' + selected.id + '),and(sender_id.eq.' + selected.id + ',recipient_id.eq.' + user.id + ')';
      const { data, error } = await client.from('direct_messages').select('*').or(filter).order('created_at');
      if (error) throw error;
      if (!data.length) messages.appendChild(node('p', 'No messages yet. Start the conversation!'));
      data.forEach(function (item) {
        const card = node('article', null, 'message');
        card.appendChild(node('div', item.content));
        card.appendChild(node('div', (item.sender_id === user.id ? 'You' : selected.username) + ' · ' + new Date(item.created_at).toLocaleString(), 'message-meta'));
        messages.appendChild(card);
      });
    }

    async function loadFriends() {
      const { data: rows, error } = await client.from('friendships').select('user_id, friend_id').or('user_id.eq.' + user.id + ',friend_id.eq.' + user.id);
      if (error) throw error;
      const ids = Array.from(new Set((rows || []).map(function (row) { return row.user_id === user.id ? row.friend_id : row.user_id; })));
      const profilesResult = ids.length ? await client.from('profiles').select('id, username').in('id', ids) : { data: [], error: null };
      if (profilesResult.error) throw profilesResult.error;
      friends.splice(0, friends.length, ...(profilesResult.data || []));
      list.replaceChildren();
      if (!friends.length) list.appendChild(node('p', 'No friends added yet.'));
      friends.forEach(function (friend) {
        const button = node('button', friend.username, 'friend-button');
        button.type = 'button';
        button.addEventListener('click', function () { selected = friend; renderChat().catch(function (error) { say(friendlyError(error)); }); });
        list.appendChild(button);
      });
      if (selected && !friends.some(function (friend) { return friend.id === selected.id; })) selected = null;
      await renderChat();
    }

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const name = document.getElementById('friend-name').value.trim();
      if (!name) return;
      say('Looking up ' + name + '…');
      const { data: target, error: lookupError } = await client.from('profiles').select('id, username').ilike('username', name).maybeSingle();
      if (lookupError) { say('Could not find account: ' + friendlyError(lookupError)); return; }
      if (!target) { say('No Supabase account found with that username.'); return; }
      if (target.id === user.id) { say('You cannot add yourself as a friend.'); return; }
      if (friends.some(function (friend) { return friend.id === target.id; })) { say('You are already connected with ' + target.username + '.'); return; }
      const { error } = await client.from('friendships').insert({ user_id: user.id, friend_id: target.id });
      if (error) { say('Could not add friend: ' + friendlyError(error)); return; }
      document.getElementById('friend-name').value = '';
      say('Added ' + target.username + ' to your friends.');
      await loadFriends();
    });

    messageForm.addEventListener('submit', async function (event) {
      event.preventDefault();
      const content = messageInput.value.trim();
      if (!selected || !content) return;
      const { error } = await client.from('direct_messages').insert({ sender_id: user.id, recipient_id: selected.id, content: content });
      if (error) { say('Could not send message: ' + friendlyError(error)); return; }
      messageInput.value = '';
      say('Message sent.');
      await renderChat();
    });
    await loadFriends();
  }

  async function eventsPage() {
    const user = await getUser();
    const form = document.getElementById('event-form');
    const panel = document.getElementById('event-form-panel');
    const list = document.getElementById('events-list');
    const signIn = document.getElementById('sign-in-note');
    if (!user) {
      signIn.textContent = 'Log in to plan an activity or RSVP. You can still browse events.';
      panel.hidden = true;
    } else {
      const profile = await getProfile(user.id);
      signIn.textContent = 'Signed in as ' + (profile ? profile.username : 'your account') + '. Choose a response on any event.';
    }

    async function loadEvents() {
      const { data: eventRows, error } = await client.from('events').select('*').order('event_date');
      if (error) throw error;
      list.replaceChildren();
      if (!eventRows.length) { list.appendChild(node('p', 'No activities planned yet. Be the first to make a plan!', 'event-card panel')); return; }
      const ids = eventRows.map(function (item) { return item.id; });
      const hostIds = Array.from(new Set(eventRows.map(function (item) { return item.host_id; })));
      const results = await Promise.all([
        client.from('profiles').select('id, username').in('id', hostIds),
        client.from('event_responses').select('*').in('event_id', ids),
        client.from('event_messages').select('*').in('event_id', ids).order('created_at')
      ]);
      results.forEach(function (result) { if (result.error) throw result.error; });
      const names = Object.fromEntries((results[0].data || []).map(function (item) { return [item.id, item.username]; }));
      const responses = results[1].data || [];
      const chats = results[2].data || [];
      const chatUserIds = Array.from(new Set(chats.map(function (item) { return item.author_id; })));
      const chatProfiles = chatUserIds.length ? await client.from('profiles').select('id, username').in('id', chatUserIds) : { data: [], error: null };
      if (chatProfiles.error) throw chatProfiles.error;
      (chatProfiles.data || []).forEach(function (item) { names[item.id] = item.username; });

      eventRows.forEach(function (item) {
        const card = node('article', null, 'event-card panel');
        card.appendChild(node('h2', item.title));
        card.appendChild(node('p', new Date(item.event_date).toLocaleString() + (item.location ? ' · ' + item.location : '') + ' · Planned by ' + (names[item.host_id] || 'Member'), 'event-meta'));
        if (item.description) card.appendChild(node('p', item.description, 'event-details'));
        const currentResponses = responses.filter(function (response) { return response.event_id === item.id; });
        const counts = { yes: 0, no: 0, maybe: 0 };
        currentResponses.forEach(function (response) { counts[response.response]++; });
        card.appendChild(node('p', 'Can make it: ' + counts.yes + ' · Can’t make it: ' + counts.no + ' · Not sure: ' + counts.maybe, 'rsvp-summary'));
        const actions = node('div', null, 'rsvp-actions');
        [['yes', 'I can be there!'], ['no', 'I can’t make it'], ['maybe', 'I’m not sure yet']].forEach(function (choice) {
          const button = node('button', choice[1]);
          button.type = 'button';
          button.disabled = !user;
          button.setAttribute('aria-pressed', String(currentResponses.some(function (r) { return user && r.user_id === user.id && r.response === choice[0]; })));
          button.addEventListener('click', async function () {
            const { error } = await client.from('event_responses').upsert({ event_id: item.id, user_id: user.id, response: choice[0] }, { onConflict: 'event_id,user_id' });
            if (error) say('Could not save RSVP: ' + friendlyError(error)); else { say('Your RSVP was saved.'); await loadEvents(); }
          });
          actions.appendChild(button);
        });
        card.appendChild(actions);
        const attendees = node('ul', null, 'rsvp-list');
        currentResponses.forEach(function (response) {
          attendees.appendChild(node('li', (names[response.user_id] || 'Member') + ' — ' + response.response));
        });
        if (attendees.childElementCount) card.appendChild(attendees);
        const chatSection = node('section', null, 'event-chat');
        chatSection.appendChild(node('h3', 'Event chat'));
        const chatList = node('div', null, 'event-chat-messages');
        const eventChat = chats.filter(function (chat) { return chat.event_id === item.id; });
        if (!eventChat.length) chatList.appendChild(node('p', 'No messages yet. Start the conversation!'));
        eventChat.forEach(function (chat) {
          const entry = node('article', null, 'event-chat-message');
          entry.appendChild(node('div', chat.content));
          entry.appendChild(node('div', (names[chat.author_id] || 'Member') + ' · ' + new Date(chat.created_at).toLocaleString(), 'event-chat-meta'));
          chatList.appendChild(entry);
        });
        chatSection.appendChild(chatList);
        if (user) {
          const chatForm = node('form', null, 'event-chat-form');
          const input = node('textarea'); input.maxLength = 1000; input.required = true; input.placeholder = 'Write a message about this event...';
          const send = node('button', 'Send message'); send.type = 'submit';
          chatForm.append(input, send);
          chatForm.addEventListener('submit', async function (event) {
            event.preventDefault();
            const content = input.value.trim(); if (!content) return;
            const { error } = await client.from('event_messages').insert({ event_id: item.id, author_id: user.id, content: content });
            if (error) say('Could not send event message: ' + friendlyError(error)); else { say('Event message sent.'); await loadEvents(); }
          });
          chatSection.appendChild(chatForm);
        }
        card.appendChild(chatSection);
        if (user && item.host_id === user.id) {
          const remove = node('button', 'Delete this event', 'delete-event'); remove.type = 'button';
          remove.addEventListener('click', async function () {
            const { error } = await client.from('events').delete().eq('id', item.id);
            if (error) say('Could not delete event: ' + friendlyError(error)); else { say('Event deleted.'); await loadEvents(); }
          });
          card.appendChild(remove);
        }
        list.appendChild(card);
      });
    }

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (!user) { say('Log in to create an event.'); return; }
      const title = document.getElementById('event-title').value.trim();
      const date = new Date(document.getElementById('event-date').value);
      if (!title || Number.isNaN(date.getTime())) { say('Please add an event name and a valid date and time.'); return; }
      const { error } = await client.from('events').insert({
        host_id: user.id, title: title,
        description: document.getElementById('event-description').value.trim(),
        location: document.getElementById('event-location').value.trim(), event_date: date.toISOString()
      });
      if (error) { say('Could not create event: ' + friendlyError(error)); return; }
      form.reset(); say('Your event was added to Supabase.'); await loadEvents();
    });
    await loadEvents();
  }

  async function quotesPage() {
    const user = await getUser();
    const form = document.getElementById('quote-form');
    const input = document.getElementById('quote-input');
    const timeInput = document.getElementById('quote-time');
    const list = document.getElementById('quotes-list');
    const count = document.getElementById('result-count');
    const signIn = document.getElementById('sign-in-note');
    if (!user) { signIn.textContent = 'Log in to add a quote. You can still browse and search the list.'; form.hidden = true; }
    else { const profile = await getProfile(user.id); signIn.textContent = 'Your quote will be posted under ' + (profile ? profile.username : 'your account') + '.'; }
    const now = new Date(); now.setMinutes(now.getMinutes() - now.getTimezoneOffset()); timeInput.value = now.toISOString().slice(0, 16);
    let quotes = [];
    async function loadQuotes() {
      const { data, error } = await client.from('quotes').select('*').order('quoted_at', { ascending: false });
      if (error) throw error;
      quotes = data || [];
      const ids = Array.from(new Set(quotes.map(function (quote) { return quote.author_id; })));
      const profileRows = ids.length ? await client.from('profiles').select('id, username').in('id', ids) : { data: [], error: null };
      if (profileRows.error) throw profileRows.error;
      const names = Object.fromEntries((profileRows.data || []).map(function (profile) { return [profile.id, profile.username]; }));
      render(names);
    }
    function render(names) {
      const nameQuery = document.getElementById('search-name').value.trim().toLowerCase();
      const timeQuery = document.getElementById('search-time').value.trim().toLowerCase();
      const quoteQuery = document.getElementById('search-quote').value.trim().toLowerCase();
      const matching = quotes.filter(function (quote) {
        const dateText = new Date(quote.quoted_at).toLocaleString();
        return (names[quote.author_id] || '').toLowerCase().includes(nameQuery) && dateText.toLowerCase().includes(timeQuery) && quote.content.toLowerCase().includes(quoteQuery);
      });
      list.replaceChildren();
      count.textContent = matching.length + (matching.length === 1 ? ' quote found.' : ' quotes found.');
      if (!matching.length) { list.appendChild(node('p', quotes.length ? 'No quotes match those searches.' : 'No quotes yet. Sign in and add the first one!', 'panel')); return; }
      matching.forEach(function (quote) {
        const card = node('article', null, 'quote');
        card.appendChild(node('p', '“' + quote.content + '”', 'quote-text'));
        card.appendChild(node('p', '— ' + (names[quote.author_id] || 'Member') + ' · ' + new Date(quote.quoted_at).toLocaleString(), 'quote-meta'));
        if (user && quote.author_id === user.id) {
          const remove = node('button', 'Delete quote'); remove.type = 'button';
          remove.addEventListener('click', async function () {
            const { error } = await client.from('quotes').delete().eq('id', quote.id);
            if (error) say('Could not delete quote: ' + friendlyError(error)); else { say('Quote deleted.'); await loadQuotes(); }
          });
          card.appendChild(remove);
        }
        list.appendChild(card);
      });
    }
    ['search-name', 'search-time', 'search-quote'].forEach(function (id) {
      document.getElementById(id).addEventListener('input', function () {
        const profiles = Object.fromEntries(quotes.map(function (quote) { return [quote.author_id, quote.author_name || '']; }));
        render(profiles);
      });
    });
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (!user) { say('Log in to add a quote.'); return; }
      const quotedAt = new Date(timeInput.value);
      const content = input.value.trim();
      if (!content || Number.isNaN(quotedAt.getTime())) { say('Add quote text and choose a valid date and time.'); return; }
      const { error } = await client.from('quotes').insert({ author_id: user.id, content: content, quoted_at: quotedAt.toISOString() });
      if (error) { say('Could not save quote: ' + friendlyError(error)); return; }
      input.value = ''; say('Your quote was saved to Supabase.'); await loadQuotes();
    });
    await loadQuotes();
  }

  start();
})();
