import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let session = null;
let loginMode = 'signin'; // 'signin' | 'signup'
let loginMsg = null;
let authBusy = false;

let subjects = [];       // [{id, name}]
let students = {};       // subjectId -> [{id, name, phone, notified_5}]
let dates = {};          // subjectId -> ['YYYY-MM-DD', ...]
let attendance = {};     // subjectId -> { studentId: { date: status } }
let notifications = [];
let selectedSubjectId = null;

let drawerOpen = false;
let pendingAddSubject = false;
let pendingAddStudentFor = null;
let pendingAddDateFor = null;
let dataLoading = false;

function escapeHtml(s){
  return (s || '').toString().replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function hashRot(str){
  let h = 0;
  for(let i=0;i<str.length;i++){ h = (h*31 + str.charCodeAt(i)) & 0xffffffff; }
  return ((h % 7) - 3) + 'deg';
}
function fmtDate(d){
  const dt = new Date(d + 'T00:00:00');
  return dt.toLocaleDateString('en-US', { month:'short', day:'numeric' });
}
function showToast(msg, isErr){
  const root = document.getElementById('toastRoot');
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.innerHTML = `<span class="dot"></span><span>${escapeHtml(msg)}</span>`;
  root.appendChild(el);
  setTimeout(()=>{ el.style.opacity='0'; el.style.transition='opacity 0.3s'; setTimeout(()=>el.remove(),300); }, 4200);
}

// ---------- Auth ----------
supabase.auth.onAuthStateChange((_event, sess) => {
  session = sess;
  if(session){
    loadAllData();
  } else {
    subjects = []; students = {}; dates = {}; attendance = {}; notifications = []; selectedSubjectId = null;
    render();
  }
});

async function init(){
  const { data } = await supabase.auth.getSession();
  session = data.session;
  if(session){ await loadAllData(); }
  else { render(); }
}

window.__setLoginMode = function(mode){ loginMode = mode; loginMsg = null; render(); };

window.__onAuthSubmit = async function(ev){
  ev.preventDefault();
  const form = ev.target;
  const email = form.email.value.trim();
  const password = form.password.value;
  authBusy = true; loginMsg = null; render();
  try{
    let res;
    if(loginMode === 'signup'){
      res = await supabase.auth.signUp({ email, password });
    } else {
      res = await supabase.auth.signInWithPassword({ email, password });
    }
    if(res.error){
      loginMsg = { text: res.error.message, error: true };
    } else if(loginMode === 'signup' && !res.data.session){
      loginMsg = { text: 'Account created. Check your email to confirm, then sign in.', error: false };
      loginMode = 'signin';
    }
  }catch(e){
    loginMsg = { text: e.message || 'Something went wrong.', error: true };
  }
  authBusy = false;
  render();
};

window.__signOut = async function(){
  await supabase.auth.signOut();
};

// ---------- Data loading ----------
async function loadAllData(){
  dataLoading = true; render();
  const uid = session.user.id;

  const [subjRes, studRes, dateRes, attRes, notifRes] = await Promise.all([
    supabase.from('subjects').select('*').eq('user_id', uid).order('created_at'),
    supabase.from('students').select('*').eq('user_id', uid).order('created_at'),
    supabase.from('class_dates').select('*').eq('user_id', uid).order('date'),
    supabase.from('attendance').select('*').eq('user_id', uid),
    supabase.from('notifications').select('*').eq('user_id', uid).order('created_at', { ascending:false }),
  ]);

  if(subjRes.error){ showToast('Failed to load subjects: ' + subjRes.error.message, true); }

  subjects = subjRes.data || [];
  students = {}; dates = {}; attendance = {};
  subjects.forEach(s => { students[s.id] = []; dates[s.id] = []; attendance[s.id] = {}; });

  (studRes.data || []).forEach(st => { if(students[st.subject_id]) students[st.subject_id].push(st); });
  (dateRes.data || []).forEach(d => { if(dates[d.subject_id]) dates[d.subject_id].push(d.date); });
  (attRes.data || []).forEach(a => {
    if(!attendance[a.subject_id]) return;
    attendance[a.subject_id][a.student_id] = attendance[a.subject_id][a.student_id] || {};
    attendance[a.subject_id][a.student_id][a.date] = a.status;
  });
  notifications = notifRes.data || [];

  if(!selectedSubjectId && subjects.length) selectedSubjectId = subjects[0].id;
  dataLoading = false;
  render();
}

function absenceCount(subjectId, studentId){
  const rec = (attendance[subjectId] && attendance[subjectId][studentId]) || {};
  return Object.values(rec).filter(v => v === 'A').length;
}

async function checkNotify(subjectId, student){
  const count = absenceCount(subjectId, student.id);
  const subject = subjects.find(s => s.id === subjectId);
  if(count >= 5 && !student.notified_5){
    student.notified_5 = true;
    const message = `Hi, this is an automated notice from ${subject.name}. ${student.name} has reached 5 absences in this class. Please contact the school if you have questions.`;
    await supabase.from('students').update({ notified_5: true }).eq('id', student.id);
    const { data, error } = await supabase.from('notifications').insert({
      user_id: session.user.id,
      subject_id: subjectId,
      student_id: student.id,
      subject_name: subject.name,
      student_name: student.name,
      phone: student.phone || null,
      message
    }).select().single();
    if(!error){ notifications.unshift(data); }
    showToast(`Simulated SMS sent to guardian of ${student.name} (${subject.name}, 5 absences)`);
  } else if(count < 5 && student.notified_5){
    student.notified_5 = false;
    await supabase.from('students').update({ notified_5: false }).eq('id', student.id);
  }
}

// ---------- Actions ----------
window.__addSubject = async function(name){
  if(!name || !name.trim()) return;
  const { data, error } = await supabase.from('subjects')
    .insert({ user_id: session.user.id, name: name.trim() }).select().single();
  if(error){ showToast('Could not add subject: ' + error.message, true); return; }
  subjects.push(data);
  students[data.id] = []; dates[data.id] = []; attendance[data.id] = {};
  selectedSubjectId = data.id;
  pendingAddSubject = false;
  render();
};

window.__deleteSubject = async function(id, ev){
  ev.stopPropagation();
  if(!confirm('Delete this subject and all its attendance records?')) return;
  const { error } = await supabase.from('subjects').delete().eq('id', id);
  if(error){ showToast('Could not delete subject: ' + error.message, true); return; }
  subjects = subjects.filter(s => s.id !== id);
  delete students[id]; delete dates[id]; delete attendance[id];
  if(selectedSubjectId === id){ selectedSubjectId = subjects.length ? subjects[0].id : null; }
  render();
};

window.__selectSubject = function(id){
  selectedSubjectId = id;
  pendingAddStudentFor = null;
  pendingAddDateFor = null;
  render();
};

window.__addStudent = async function(subjectId, name, phone){
  if(!name || !name.trim()) return;
  const { data, error } = await supabase.from('students').insert({
    user_id: session.user.id, subject_id: subjectId, name: name.trim(), phone: (phone||'').trim() || null
  }).select().single();
  if(error){ showToast('Could not add student: ' + error.message, true); return; }
  students[subjectId].push(data);
  pendingAddStudentFor = null;
  render();
};

window.__removeStudent = async function(subjectId, studentId){
  if(!confirm('Remove this student from the roster?')) return;
  const { error } = await supabase.from('students').delete().eq('id', studentId);
  if(error){ showToast('Could not remove student: ' + error.message, true); return; }
  students[subjectId] = students[subjectId].filter(s => s.id !== studentId);
  if(attendance[subjectId]) delete attendance[subjectId][studentId];
  render();
};

window.__addDate = async function(subjectId, dateStr){
  if(!dateStr) return;
  if(dates[subjectId].includes(dateStr)){ pendingAddDateFor = null; render(); return; }
  const { error } = await supabase.from('class_dates').insert({
    user_id: session.user.id, subject_id: subjectId, date: dateStr
  });
  if(error){ showToast('Could not add date: ' + error.message, true); return; }
  dates[subjectId].push(dateStr);
  dates[subjectId].sort();
  pendingAddDateFor = null;
  render();
};

window.__removeDate = async function(subjectId, dateStr){
  if(!confirm('Remove the ' + fmtDate(dateStr) + ' column? Attendance marks for that date will be lost.')) return;
  const { error } = await supabase.from('class_dates').delete()
    .eq('subject_id', subjectId).eq('date', dateStr);
  if(error){ showToast('Could not remove date: ' + error.message, true); return; }
  dates[subjectId] = dates[subjectId].filter(d => d !== dateStr);
  Object.keys(attendance[subjectId]).forEach(studentId => { delete attendance[subjectId][studentId][dateStr]; });
  for(const st of students[subjectId]) await checkNotify(subjectId, st);
  render();
};

window.__cycleStatus = async function(subjectId, studentId, dateStr){
  attendance[subjectId][studentId] = attendance[subjectId][studentId] || {};
  const order = ['', 'P', 'A', 'L'];
  const cur = attendance[subjectId][studentId][dateStr] || '';
  const next = order[(order.indexOf(cur) + 1) % order.length];

  if(next === ''){
    delete attendance[subjectId][studentId][dateStr];
    const { error } = await supabase.from('attendance').delete()
      .eq('student_id', studentId).eq('date', dateStr);
    if(error){ showToast('Could not update attendance: ' + error.message, true); }
  } else {
    attendance[subjectId][studentId][dateStr] = next;
    const { error } = await supabase.from('attendance').upsert({
      user_id: session.user.id, subject_id: subjectId, student_id: studentId, date: dateStr, status: next
    }, { onConflict: 'student_id,date' });
    if(error){ showToast('Could not update attendance: ' + error.message, true); }
  }
  const student = students[subjectId].find(s => s.id === studentId);
  await checkNotify(subjectId, student);
  render();
};

window.__toggleDrawer = function(open){ drawerOpen = open; render(); };
window.__showAddSubject = function(){ pendingAddSubject = true; render(); };
window.__showAddStudent = function(subjectId){ pendingAddStudentFor = subjectId; render(); };
window.__showAddDate = function(subjectId){ pendingAddDateFor = subjectId; render(); };
window.__cancelForms = function(){ pendingAddSubject = false; pendingAddStudentFor = null; pendingAddDateFor = null; render(); };

window.__onFormSubmit = function(kind, subjectId, ev){
  ev.preventDefault();
  const form = ev.target;
  if(kind === 'subject'){ window.__addSubject(form.subjectName.value); }
  else if(kind === 'student'){ window.__addStudent(subjectId, form.studentName.value, form.studentPhone.value); }
  else if(kind === 'date'){ window.__addDate(subjectId, form.dateVal.value); }
};

// ---------- Render ----------
function render(){
  const app = document.getElementById('app');

  if(!session){
    app.innerHTML = renderLogin();
    return;
  }

  if(dataLoading && subjects.length === 0){
    app.innerHTML = `<div class="boot">Loading your register…</div>`;
    return;
  }

  app.innerHTML = `
    <div class="app-shell">
      <div class="sidebar">
        <div class="brand">
          <div>
            <div class="eyebrow">Attendance Register</div>
            <h1 class="display">Roll Call</h1>
          </div>
          <button class="signout-btn" onclick="__signOut()">Sign out</button>
        </div>
        <div class="subject-list">
          ${subjects.map(s => `
            <div class="subject-tab ${s.id === selectedSubjectId ? 'active' : ''}" onclick="__selectSubject('${s.id}')">
              <span class="name-wrap">${escapeHtml(s.name)}</span>
              <span class="count">${(students[s.id]||[]).length}</span>
              <span class="del-x" onclick="__deleteSubject('${s.id}', event)" title="Delete subject">✕</span>
            </div>
          `).join('')}
        </div>
        <div class="add-subject-row">
          ${pendingAddSubject ? `
            <form class="add-subject-form" onsubmit="__onFormSubmit('subject', null, event)">
              <input type="text" name="subjectName" placeholder="Subject name" autofocus style="width:100%;">
              <button class="btn secondary" type="submit" style="padding:8px 10px;">Add</button>
            </form>
          ` : `<button class="ghost-btn" onclick="__showAddSubject()">+ Add subject</button>`}
        </div>
        <div class="sidebar-foot">
          <button class="foot-btn" onclick="__toggleDrawer(true)">
            <span class="notif-dot"></span> Notification log (${notifications.length})
          </button>
        </div>
      </div>

      <div class="main">${renderMain()}</div>

      <div class="drawer-overlay ${drawerOpen ? 'open' : ''}" onclick="__toggleDrawer(false)"></div>
      <div class="drawer ${drawerOpen ? 'open' : ''}">
        <div class="drawer-head">
          <h3 class="display">SMS Log</h3>
          <button class="drawer-close" onclick="__toggleDrawer(false)">✕</button>
        </div>
        <div class="drawer-body">
          <div class="drawer-note">These messages are <strong>simulated</strong>, not actually delivered — sending real SMS requires a provider like Twilio behind a server. This log shows exactly what would be sent, the moment a student crosses 5 absences, and is now saved permanently in your database.</div>
          ${notifications.length === 0 ? `<div class="notif-empty">No notifications yet.</div>` :
            notifications.map(n => `
              <div class="notif-card">
                <div class="meta">${new Date(n.created_at).toLocaleString()} · ${escapeHtml(n.subject_name)}</div>
                <div class="msg"><strong>To ${escapeHtml(n.phone || '(no number on file)')}:</strong><br>${escapeHtml(n.message)}</div>
              </div>
            `).join('')
          }
        </div>
      </div>
    </div>
  `;
}

function renderMain(){
  if(subjects.length === 0){
    return `
      <div class="empty-state">
        <h2 class="display">No subjects yet</h2>
        <p>Add your first subject from the sidebar to start taking attendance.</p>
        <button class="btn" onclick="__showAddSubject()">+ Add subject</button>
      </div>
    `;
  }
  const subject = subjects.find(s => s.id === selectedSubjectId) || subjects[0];
  if(selectedSubjectId !== subject.id) selectedSubjectId = subject.id;
  const subjStudents = students[subject.id] || [];
  const subjDates = dates[subject.id] || [];

  return `
    <div class="subj-header">
      <div>
        <div class="eyebrow">Subject</div>
        <h2 class="display">${escapeHtml(subject.name)}</h2>
      </div>
      <div class="subj-actions">
        <button class="btn secondary" onclick="__showAddStudent('${subject.id}')">+ Add student</button>
        <button class="btn" onclick="__showAddDate('${subject.id}')">+ Add date</button>
      </div>
    </div>

    ${pendingAddStudentFor === subject.id ? `
      <form class="inline-form" onsubmit="__onFormSubmit('student', '${subject.id}', event)">
        <div><label>Student name</label><input type="text" name="studentName" required autofocus></div>
        <div><label>Guardian phone</label><input type="tel" name="studentPhone" placeholder="+1 555 123 4567"></div>
        <button class="btn" type="submit" style="align-self:flex-end;">Add student</button>
        <button class="btn secondary" type="button" style="align-self:flex-end;" onclick="__cancelForms()">Cancel</button>
      </form>
    ` : ''}

    ${pendingAddDateFor === subject.id ? `
      <form class="inline-form" onsubmit="__onFormSubmit('date', '${subject.id}', event)">
        <div><label>Class date</label><input type="date" name="dateVal" required autofocus value="${new Date().toISOString().slice(0,10)}"></div>
        <button class="btn" type="submit" style="align-self:flex-end;">Add date column</button>
        <button class="btn secondary" type="button" style="align-self:flex-end;" onclick="__cancelForms()">Cancel</button>
      </form>
    ` : ''}

    ${subjStudents.length === 0 ? `
      <div class="empty-state" style="margin-top:40px;">
        <h2 class="display" style="font-size:18px;">No students in this subject yet</h2>
        <p>Add students to start marking attendance.</p>
      </div>
    ` : subjDates.length === 0 ? `
      <div class="empty-state" style="margin-top:40px;">
        <h2 class="display" style="font-size:18px;">No class dates yet</h2>
        <p>Add a date column to begin marking present, absent, or late.</p>
      </div>
    ` : `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th style="min-width:190px;">Student</th>
              ${subjDates.map(d => `<th class="date-col">${fmtDate(d)}<div style="font-weight:400;opacity:0.6;cursor:pointer;font-size:10px;margin-top:2px;" onclick="__removeDate('${subject.id}','${d}')" title="Remove date">remove ✕</div></th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${subjStudents.map(st => {
              const count = absenceCount(subject.id, st.id);
              return `
              <tr>
                <td>
                  <div class="student-name">${escapeHtml(st.name)}
                    <span class="absence-badge ${count >= 5 ? 'warn' : ''}">${count}/5 absent</span>
                    <button class="rm-student" onclick="__removeStudent('${subject.id}','${st.id}')" title="Remove student">✕</button>
                  </div>
                  <div class="student-phone">${st.phone ? escapeHtml(st.phone) : 'no guardian number'}</div>
                </td>
                ${subjDates.map(d => {
                  const status = (attendance[subject.id][st.id] && attendance[subject.id][st.id][d]) || '';
                  const rot = hashRot(st.id + d);
                  return `<td class="stamp-cell"><button class="stamp ${status}" style="--rot:${rot};" onclick="this.classList.add('pop'); __cycleStatus('${subject.id}','${st.id}','${d}')">${status || '—'}</button></td>`;
                }).join('')}
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      <div class="legend">
        <span class="p"><i></i>Present</span>
        <span class="a"><i></i>Absent</span>
        <span class="l"><i></i>Late</span>
        <span style="opacity:0.7;">Click a cell to cycle: — → P → A → L</span>
      </div>
    `}
  `;
}

function renderLogin(){
  const isSignup = loginMode === 'signup';
  return `
    <div class="login-wrap">
      <div class="login-card">
        <div class="eyebrow">Attendance Register</div>
        <h1 class="display">${isSignup ? 'Create your account' : 'Sign in to Roll Call'}</h1>
        <form onsubmit="__onAuthSubmit(event)">
          <label>Email</label>
          <input type="email" name="email" required autofocus>
          <label>Password</label>
          <input type="password" name="password" required minlength="6">
          <div class="row-actions">
            <button class="btn" type="submit" ${authBusy ? 'disabled' : ''} style="flex:1;">
              ${authBusy ? 'Please wait…' : (isSignup ? 'Create account' : 'Sign in')}
            </button>
          </div>
        </form>
        ${loginMsg ? `<div class="login-msg ${loginMsg.error ? 'error' : ''}">${escapeHtml(loginMsg.text)}</div>` : ''}
        <div style="margin-top:16px; font-size:12.5px; color:var(--muted);">
          ${isSignup
            ? `Already have an account? <a href="#" onclick="__setLoginMode('signin');return false;">Sign in</a>`
            : `First time here? <a href="#" onclick="__setLoginMode('signup');return false;">Create an account</a>`}
        </div>
      </div>
    </div>
  `;
}

init();
