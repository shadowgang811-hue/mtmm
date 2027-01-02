(() => {
  "use strict";
  const $ = (s, root=document) => root.querySelector(s);
  const $$ = (s, root=document) => [...root.querySelectorAll(s)];
  let activeThread = null, activeRecipient = null, editingProduct = null, productCache = [];
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const money = value => "UGX " + Number(value || 0).toLocaleString("en-UG");
  async function api(path, options={}) {
    const user = window.firebase?.auth?.().currentUser;
    const headers = {...(options.body ? {"Content-Type":"application/json"} : {})};
    if (user) headers.Authorization = "Bearer " + await user.getIdToken();
    const response = await fetch("/api/" + path, {method:options.method || "GET",headers,credentials:"same-origin",body:options.body});
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(data.error || "MTMM could not complete that request.");
    return data;
  }
  function showStatus(message) { const node=$("[data-member-photo-status]"); if(node) node.textContent=message; }
  async function imageData(file) {
    if (!file || !/^image\\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Choose a JPEG, PNG or WebP image.");
    if (typeof createImageBitmap !== "function") return await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file);});
    const bitmap=await createImageBitmap(file), scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement("canvas"); canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
    canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();return canvas.toDataURL("image/jpeg",.82);
  }
  async function loadCoverPhotos() {
    for (const [kind,selector] of [["store",".mtmm-business-cover"],["profile","[data-member-profile-image]"]]) {
      try { const response=await fetch("/api/media/"+kind,{credentials:"same-origin",cache:"no-store"});if(!response.ok)continue;const url=URL.createObjectURL(await response.blob());
        if(kind==="store"){const el=$(selector);if(el)el.style.backgroundImage='linear-gradient(0deg,#12221850,transparent 55%),url("'+url+'")';}
        else {const img=$(selector);if(img){img.src=url;img.hidden=false;const initials=$("[data-member-profile-initials]");if(initials)initials.hidden=true;}}
      } catch {}
    }
  }
  async function uploadPhoto(kind,file) {
    try {showStatus("Preparing photo…");const dataUrl=await imageData(file);await api("media/upload",{method:"POST",body:JSON.stringify({kind,dataUrl})});
      if(kind==="store"){$(".mtmm-business-cover").style.backgroundImage='linear-gradient(0deg,#12221850,transparent 55%),url("'+dataUrl+'")';}
      else {const img=$("[data-member-profile-image]");img.src=dataUrl;img.hidden=false;$("[data-member-profile-initials]").hidden=true;}
      showStatus("Photo updated successfully.");
    } catch(error){showStatus(error.message || "Photo could not be updated.");}
  }
  function bindPhotos(){
    const cover=$("[data-member-business-cover]"), avatar=$("[data-member-profile-avatar]");
    const coverInput=$("[data-member-business-file]"), avatarInput=$("[data-member-profile-file]");
    if(cover&&coverInput){let last=0;const pick=()=>coverInput.click();cover.addEventListener("dblclick",pick);cover.addEventListener("touchend",e=>{const now=Date.now();if(now-last<360){e.preventDefault();pick();last=0;}else last=now;},{passive:false});cover.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();pick();}});coverInput.addEventListener("change",()=>{if(coverInput.files[0])uploadPhoto("store",coverInput.files[0]);coverInput.value="";});}
    if(avatar&&avatarInput){avatar.addEventListener("click",()=>avatarInput.click());avatarInput.addEventListener("change",()=>{if(avatarInput.files[0])uploadPhoto("profile",avatarInput.files[0]);avatarInput.value="";});}
  }
  function activateTab(tab) {
    $$("[data-account-tab]").forEach(b=>b.classList.toggle("is-active",b.dataset.accountTab===tab));
    $$("[data-account-panel]").forEach(p=>p.classList.toggle("is-active",p.dataset.accountPanel===tab));
    if(tab==="messages")loadThreads();
  }
  async function loadProducts() {
    const grid=$("[data-account-products]"); if(!grid)return;
    try {const result=await api("products?mine=1");productCache=result.products||[];$("[data-account-product-count]").textContent=productCache.length;
      if(!productCache.length){grid.innerHTML='<div class="mtmm-empty">You have not published any products yet. Add your first product to make it visible in MTMM Market.</div>';return;}
      grid.innerHTML=productCache.map(p=>'<article class="mtmm-product-card" data-product-id="'+escapeHtml(p.id)+'">'+(p.imageUrl?'<img src="'+escapeHtml(p.imageUrl)+'" alt="'+escapeHtml(p.name)+'" loading="lazy">':'<div class="mtmm-empty">No product photo</div>')+'<div class="mtmm-product-info"><strong>'+escapeHtml(p.name)+'</strong><small>'+escapeHtml(p.unit)+' · Stock '+escapeHtml(p.stock)+'</small><b>'+money(p.price)+'</b><button type="button" data-product-edit="'+escapeHtml(p.id)+'">Edit</button></div></article>').join("");
    } catch(error){grid.innerHTML='<div class="mtmm-empty">'+escapeHtml(error.message)+'</div>';}
  }
  function openProductForm(product=null) {
    editingProduct=product;const form=$("[data-account-product-form]");form.hidden=false;
    $("[data-product-form-title]").textContent=product?"Edit product":"Add a product";
    for(const name of ["name","category","unit","price","stock","description"])form.elements[name].value=product?.[name]??(name==="stock"?1:"");
    form.elements.photo.value="";$("[data-product-form-status]").textContent="";
    form.scrollIntoView({behavior:"smooth",block:"start"});
  }
  async function saveProduct(event) {
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]');button.disabled=true;
    try {const values=Object.fromEntries(["name","category","unit","price","stock","description"].map(k=>[k,form.elements[k].value]));
      values.price=Number(values.price);values.stock=Number(values.stock);
      const file=form.elements.photo.files[0];if(file)values.imageDataUrl=await imageData(file);
      await api("products"+(editingProduct?"/"+encodeURIComponent(editingProduct.id):""),{method:"POST",body:JSON.stringify(values)});
      form.hidden=true;editingProduct=null;await loadProducts();
    } catch(error){$("[data-product-form-status]").textContent=error.message;} finally{button.disabled=false;}
  }
  async function loadThreads() {
    const box=$("[data-message-threads]");if(!box)return;
    try{const data=await api("messages/threads");const threads=data.threads||[];
      box.innerHTML=threads.length?threads.map(t=>'<button type="button" class="mtmm-thread '+(activeThread===t.id?'is-active':'')+'" data-thread-id="'+escapeHtml(t.id)+'" data-other-id="'+escapeHtml(t.otherUserId)+'"><span class="mtmm-thread-avatar">'+escapeHtml(String(t.otherName||"MT").split(/\\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase())+'</span><span class="mtmm-thread-copy"><strong>'+escapeHtml(t.otherName)+'</strong><small>'+escapeHtml(t.lastMessage||"Start a conversation")+'</small></span></button>').join(""):'<p class="mtmm-empty">No conversations yet. Choose New to message any MTMM member.</p>';
      const unread=threads.reduce((n,t)=>n+Number(t.unread||0),0),badge=$("[data-account-unread]");badge.textContent=unread;badge.hidden=!unread;
    }catch(error){box.innerHTML='<p class="mtmm-empty">'+escapeHtml(error.message)+'</p>';}
  }
  async function openThread(id,recipientId,name) {
    activeThread=id;activeRecipient=recipientId;const chat=$("[data-message-chat]");
    try{const data=await api("messages/threads/"+encodeURIComponent(id));chat.innerHTML='<div class="mtmm-chat-top">'+escapeHtml(name)+'</div><div class="mtmm-chat-messages">'+(data.messages||[]).map(m=>'<div class="mtmm-bubble '+(m.senderId===window.mtmmCurrentUserId?'mine':'')+'">'+escapeHtml(m.body)+'</div>').join("")+'</div><form class="mtmm-chat-compose" data-chat-compose><input name="message" maxlength="4000" placeholder="Write a message…" required><button type="submit">Send</button></form>';
      const form=$("[data-chat-compose]",chat);form.addEventListener("submit",sendMessage);const scroll=$(".mtmm-chat-messages",chat);scroll.scrollTop=scroll.scrollHeight;await loadThreads();
    }catch(error){chat.innerHTML='<div class="mtmm-empty">'+escapeHtml(error.message)+'</div>';}
  }
  async function sendMessage(event) {
    event.preventDefault();const input=event.currentTarget.elements.message,body=input.value.trim();if(!body||!activeRecipient)return;
    const button=event.currentTarget.querySelector("button");button.disabled=true;
    try{const result=await api("messages/send",{method:"POST",body:JSON.stringify({recipientId:activeRecipient,message:body})});activeThread=result.conversationId;await openThread(activeThread,activeRecipient,$(".mtmm-chat-top")?.textContent||"Conversation");}
    catch(error){showStatus(error.message);}finally{button.disabled=false;}
  }
  async function searchUsers(q) {
    const box=$("[data-message-user-results]");if(!box)return;
    if(q.trim().length<2){box.innerHTML="";return;}
    try{const data=await api("messages/users?q="+encodeURIComponent(q));box.innerHTML=(data.users||[]).map(u=>'<button type="button" class="mtmm-user-result" data-user-id="'+escapeHtml(u.id)+'" data-user-name="'+escapeHtml(u.fullName)+'"><strong>'+escapeHtml(u.fullName)+'</strong><small> · '+escapeHtml(u.role||"MTMM member")+' · '+escapeHtml(u.storeName||"")+'</small></button>').join("")||'<p class="mtmm-empty">No MTMM members found.</p>';}
    catch(error){box.innerHTML='<p class="mtmm-empty">'+escapeHtml(error.message)+'</p>';}
  }
  function bindMessaging() {
    $("[data-message-new]")?.addEventListener("click",()=>{$("[data-new-message]").hidden=false;$("[data-message-user-search]").focus();});
    $("[data-message-new-close]")?.addEventListener("click",()=>{$("[data-new-message]").hidden=true;});
    let timer;$("[data-message-user-search]")?.addEventListener("input",e=>{clearTimeout(timer);timer=setTimeout(()=>searchUsers(e.target.value),250);});
    $("[data-message-user-results]")?.addEventListener("click",async e=>{const b=e.target.closest("[data-user-id]");if(!b)return;activeRecipient=b.dataset.userId;$("[data-new-message]").hidden=true;
      const existing=$$("[data-thread-id]").find(x=>x.dataset.otherId===activeRecipient);
      if(existing)openThread(existing.dataset.threadId,activeRecipient,b.dataset.userName);
      else{const result=await api("messages/start",{method:"POST",body:JSON.stringify({recipientId:activeRecipient})});await openThread(result.conversationId,activeRecipient,b.dataset.userName);}
    });
    $("[data-message-threads]")?.addEventListener("click",e=>{const b=e.target.closest("[data-thread-id]");if(b)openThread(b.dataset.threadId,b.dataset.otherId,b.querySelector("strong")?.textContent||"Conversation");});
    $("[data-message-search]")?.addEventListener("input",e=>{$$("[data-thread-id]").forEach(b=>b.hidden=!b.textContent.toLowerCase().includes(e.target.value.toLowerCase()));});
  }
  document.addEventListener("DOMContentLoaded",()=>{bindPhotos();bindMessaging();$$("[data-account-tab]").forEach(b=>b.addEventListener("click",()=>activateTab(b.dataset.accountTab)));$("[data-account-add-product]")?.addEventListener("click",()=>openProductForm());$("[data-product-cancel]")?.addEventListener("click",()=>{$("[data-account-product-form]").hidden=true;});$("[data-account-product-form]")?.addEventListener("submit",saveProduct);$("[data-account-products]")?.addEventListener("click",e=>{const b=e.target.closest("[data-product-edit]");if(b){const p=productCache.find(x=>x.id===b.dataset.productEdit);if(p)openProductForm(p);}});
    const original=window.openAccountFromMarket; if(typeof original==="function")window.openAccountFromMarket=async function(profile){await original(profile);if(profile?.user?.role==="trader"||window.mtmmCurrentRole==="trader"){$("[data-account-tab='products']").hidden=false;activateTab("products");loadProducts();}else{$("[data-account-tab='products']").hidden=true;activateTab("messages");}loadCoverPhotos();};
  });
  const originalOpen=window.openAccountFromMarket;
  if(typeof originalOpen==="function")window.openAccountFromMarket=async function(profile){await originalOpen(profile);window.mtmmCurrentUserId=profile?.user?.id||"";const role=profile?.user?.role;if(role==="trader"){$("[data-account-tab='products']").hidden=false;activateTab("products");loadProducts();}else{$("[data-account-tab='products']").hidden=true;activateTab("messages");}loadCoverPhotos();};
  window.mtmmLoadMyProducts=loadProducts;
})();