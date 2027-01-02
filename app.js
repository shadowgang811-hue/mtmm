const firebaseConfig = {
  apiKey: "AIzaSyDoOCjz0N8RepfIwYtmnz-89LkTQEVzF-Q",
  authDomain: "mtmm-e4467.firebaseapp.com",
  projectId: "mtmm-e4467",
  storageBucket: "mtmm-e4467.firebasestorage.app",
  messagingSenderId: "439380658673",
  appId: "1:439380658673:web:a10461b4fcae5a9b70dc50"
};
if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
const firebaseAuth = firebase.auth();
const googleProvider = new firebase.auth.GoogleAuthProvider();

const views = [...document.querySelectorAll("[data-view]")];
let currentProfile = null;
let selectedLoginRole = "chairperson";
const loginRoleLabels = {chairperson:"CHAIRPERSON",committee_member:"COMMITTEE MEMBER",trader:"TRADER"};
function chooseLoginRole(role) {
  if (!loginRoleLabels[role]) return;
  selectedLoginRole = role;
  const label = document.querySelector("[data-login-role-label]");
  const heading = document.querySelector("[data-login-heading]");
  const description = document.querySelector("[data-login-description]");
  if (label) label.textContent = loginRoleLabels[role];
  if (heading) heading.textContent = role === "chairperson" ? "Welcome back, Chairperson." : role === "committee_member" ? "Welcome back, Committee Member." : "Welcome back, Trader.";
  if (description) description.textContent = role === "chairperson" ? "Sign in to manage your store and team." : "Sign in with the email invited by your chairperson.";
  const google = document.querySelector("[data-google-login]");
  const setup = document.querySelector("[data-firebase-setup]");
  const signup = document.querySelector("[data-member-signup]");
  if (google) google.hidden = role !== "chairperson";
  if (setup) setup.hidden = role !== "chairperson";
  if (signup) signup.hidden = role === "chairperson";
  if (signup && role !== "chairperson") signup.hidden = false;
  const note = document.querySelector("[data-login-note]");
  if (note) note.textContent = role === "chairperson" ? "Use your chairperson email and password or Google account." : "Use the exact email invited by your chairperson. First-time members can create their password below.";
}
document.querySelectorAll("[data-login-role]").forEach((button) => button.addEventListener("click", () => { chooseLoginRole(button.dataset.loginRole); showView("login"); }));

let memberPasswordStatusRequest = 0;
async function refreshMemberPasswordButton() {
  const signup = document.querySelector("[data-member-signup]");
  const form = document.querySelector("[data-login-form]");
  const emailField = form?.elements.identifier;
  if (!signup || selectedLoginRole === "chairperson") return;
  const email = String(emailField?.value || "").trim().toLowerCase();
  if (!email || !emailField?.checkValidity()) {
    signup.hidden = false;
    return;
  }
  const requestId = ++memberPasswordStatusRequest;
  try {
    const status = await mtmmApi("members/password-status?email=" + encodeURIComponent(email));
    if (requestId !== memberPasswordStatusRequest || String(emailField.value || "").trim().toLowerCase() !== email) return;
    signup.hidden = !status.invited || status.passwordReady;
  } catch {
    if (requestId === memberPasswordStatusRequest) signup.hidden = false;
  }
}
document.querySelector("[data-login-form]")?.elements.identifier?.addEventListener("blur", refreshMemberPasswordButton);
document.querySelector("[data-login-form]")?.elements.identifier?.addEventListener("input", () => {
  const signup = document.querySelector("[data-member-signup]");
  if (signup && selectedLoginRole !== "chairperson") signup.hidden = false;
});


function showView(name) {
  if (name === "trader-create") showTraderStep("identity");
  views.forEach((view) => view.classList.toggle("is-active", view.dataset.view === name));
  const storeSetupActive = name === "store-create";
  const chairDashboardActive = name === "chair-dashboard" || name === "committee-page" || name === "traders-page" || name === "activity-page";
  const marketActive = name === "market";
  document.body.classList.toggle("market-body", marketActive);
  if (marketActive) document.querySelectorAll("[data-market-tab]").forEach((tab) => tab.classList.toggle("is-active", tab.dataset.marketTab === "market"));
  document.querySelector(".app-shell")?.classList.toggle("market-mode", marketActive);
  document.body.classList.toggle("store-setup-body", storeSetupActive);
  document.querySelector(".app-shell")?.classList.toggle("store-setup-mode", storeSetupActive);
  document.body.classList.toggle("chair-dashboard-body", chairDashboardActive);
  document.querySelector(".app-shell")?.classList.toggle("chair-dashboard-mode", chairDashboardActive);
  document.querySelectorAll("[data-dashboard-nav]").forEach((tab) => tab.classList.toggle("is-active", chairDashboardActive && tab.dataset.dashboardNav === "account"));
  document.querySelectorAll("[data-role]").forEach((button) => button.classList.remove("is-selected"));
  const note = document.querySelector("[data-role-note]");
  if (note) note.textContent = "Select an option to continue. Registration comes in the next setup stage.";
  window.mtmmShowView = showView;
}

document.querySelectorAll("[data-show]").forEach((button) => {
  button.addEventListener("click", () => showView(button.dataset.show));
});

document.querySelectorAll("[data-home]").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    showView("home");
  });
});

document.querySelectorAll("[data-role]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll("[data-role]").forEach((item) => item.classList.remove("is-selected"));
    button.classList.add("is-selected");
    if (button.dataset.role === "Store") {
      setStoreWizardStep(1);
      showView("store-create");
      return;
    }
    if (button.dataset.role === "Trader") {
      showView("trader-create");
      return;
    }
    const note = document.querySelector("[data-role-note]");
    note.textContent = button.dataset.role + " selected. This account setup will be built after the Store foundation.";
  });
});

const storeForm = document.querySelector("[data-store-form]");
let storeWizardStep = 1;
let storePhotoData = "";
let chairPhotoData = "";

async function prepareImage(file, maxDimension) {
  if (!file || !file.type.startsWith("image/")) throw new Error("Please choose an image file.");
  if (typeof createImageBitmap !== "function") {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read that image."));
      reader.readAsDataURL(file);
    });
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}

function bindPhotoUpload(inputSelector, previewSelector, nameSelector, maxDimension, onReady) {
  const input = document.querySelector(inputSelector);
  const preview = document.querySelector(previewSelector);
  if (!input || !preview) return;
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const imageData = await prepareImage(file, maxDimension);
      preview.querySelector("img").src = imageData;
      preview.hidden = false;
      const name = document.querySelector(nameSelector);
      if (name) name.textContent = file.name;
      onReady(imageData);
    } catch (error) {
      input.value = "";
      const note = document.querySelector("[data-store-note]");
      if (note) note.textContent = error.message || "That image could not be uploaded. Please try another.";
    }
  });
}

bindPhotoUpload("#store-photo", "[data-store-photo-preview]", "[data-store-photo-name]", 1600, (image) => {
  storePhotoData = image;
  document.querySelector(".store-setup-photo").style.backgroundImage = `url("${image}")`;
});
bindPhotoUpload("#chair-photo", "[data-chair-photo-preview]", "[data-chair-photo-name]", 640, (image) => {
  chairPhotoData = image;
});
function setStoreWizardStep(step) {
  storeWizardStep = step;
  document.querySelectorAll("[data-wizard-step]").forEach((section) => {
    const active = Number(section.dataset.wizardStep) === step;
    section.hidden = !active;
    section.classList.toggle("is-current", active);
    section.querySelectorAll("input, select, textarea").forEach((field) => {
      // Photos are optional uploads; only the visible step's actual details are required.
      field.required = active && !(field instanceof HTMLInputElement && field.type === "file");
    });
  });
  const progress = document.querySelector("[data-wizard-progress]");
  if (progress) progress.textContent = step === 1 ? "01" : "02";
}
setStoreWizardStep(1);
const storeNext = document.querySelector("[data-store-next]");
if (storeNext) storeNext.addEventListener("click", () => {
  const name = document.querySelector("#store-name");
  const location = document.querySelector("#store-location");
  if (!name || !location) return;
  if (!name.reportValidity()) return;
  if (!location.reportValidity()) return;
  setStoreWizardStep(2);
  document.querySelector("#chair-name")?.focus();
});
const storeBack = document.querySelector("[data-store-back]");
if (storeBack) storeBack.addEventListener("click", () => setStoreWizardStep(1));
async function mtmmApi(path, options = {}) {
  const headers = { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) };
  if (firebaseAuth.currentUser) {
    const idToken = await firebaseAuth.currentUser.getIdToken();
    headers.Authorization = "Bearer " + idToken;
  }
  const response = await fetch("/api/" + path.replace(/^\/+/, ""), {
    method: options.method || "GET",
    credentials: "same-origin",
    headers,
    body: options.body
  });
  let result = {};
  try { result = await response.json(); } catch {}
  if (!response.ok) throw new Error(result.error || "The MTMM service could not complete that request.");
  return result;
}

function normalizeTraderPhone(value) {
  const raw = String(value || "").trim();
  let digits = raw.replace(/\D/g, "");
  let phone = "";
  if (raw.startsWith("+")) phone = "+" + digits;
  else if (digits.startsWith("00")) phone = "+" + digits.slice(2);
  else if (digits.startsWith("0")) phone = "+256" + digits.slice(1);
  else if (digits.startsWith("256")) phone = "+" + digits;
  else throw new Error("Enter your phone number with its country code, for example +256 7XX XXX XXX.");
  if (!/^\+[1-9][0-9]{7,14}$/.test(phone)) throw new Error("Enter a valid phone number with its country code.");
  return phone;
}

let traderPhoneVerificationId = "";
let traderPhoneIdentityLinked = false;
let traderRegistrationComplete = false;
let traderRecaptchaVerifier = null;
let traderVerifiedStore = null;
let traderStoreLookupTimer = null;
const traderRegistrationForm = document.querySelector("[data-trader-registration-form]");
const traderSecurityForm = document.querySelector("[data-trader-security-form]");
const traderOtpForm = document.querySelector("[data-trader-otp-form]");
const traderSteps = [...document.querySelectorAll("[data-trader-step]")];
const traderStepCount = document.querySelector("[data-trader-step-count]");
const traderNote = document.querySelector("[data-trader-registration-note]");
const traderStoreStatus = document.querySelector("[data-trader-store-status]");
const traderSecurityNote = document.querySelector("[data-trader-security-note]");
const traderOtpNote = document.querySelector("[data-trader-otp-note]");
function showTraderStep(name) {
  traderSteps.forEach((step) => {
    const active = step.dataset.traderStep === name;
    step.hidden = !active;
    step.classList.toggle("is-active", active);
  });
  if (traderStepCount) traderStepCount.textContent = name === "welcome" ? "ALL SET" : "STEP " + (name === "identity" ? "1" : name === "security" ? "2" : "3") + " OF 3";
  const panel = document.querySelector(".entry-panel");
  if (panel) panel.scrollTop = 0;
  window.scrollTo?.(0, 0);
}
function traderStoreMessage(message, state = "") {
  if (!traderStoreStatus) return;
  traderStoreStatus.textContent = message;
  traderStoreStatus.className = "trader-store-status" + (state ? " is-" + state : "");
}
async function lookupTraderStore(email) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    traderVerifiedStore = null;
    traderStoreMessage("Enter the chairperson's registered MTMM email address.");
    return null;
  }
  traderStoreMessage("Checking MTMM store account…", "checking");
  try {
    const result = await mtmmApi("trader-requests/store?chairpersonEmail=" + encodeURIComponent(normalized));
    if (String(traderSecurityForm?.elements.chairpersonEmail.value || "").trim().toLowerCase() !== normalized) return null;
    traderVerifiedStore = { ...result.store, email: normalized };
    traderStoreMessage("Store found: " + result.store.name + ". This chairperson account is registered.", "valid");
    return traderVerifiedStore;
  } catch (error) {
    if (String(traderSecurityForm?.elements.chairpersonEmail.value || "").trim().toLowerCase() !== normalized) return null;
    traderVerifiedStore = null;
    traderStoreMessage("Store email not found. Check the chairperson's registered MTMM email.", "invalid");
    return null;
  }
}
traderSecurityForm?.elements.chairpersonEmail?.addEventListener("input", () => {
  traderVerifiedStore = null;
  if (traderStoreLookupTimer) clearTimeout(traderStoreLookupTimer);
  const email = traderSecurityForm.elements.chairpersonEmail.value;
  if (!email.trim()) { traderStoreMessage("Enter the email the chairperson uses for their MTMM account."); return; }
  traderStoreMessage("Checking MTMM store account…", "checking");
  traderStoreLookupTimer = setTimeout(() => lookupTraderStore(email), 450);
});
document.querySelector("[data-trader-identity-continue]")?.addEventListener("click", () => {
  if (!traderRegistrationForm?.reportValidity()) return;
  showTraderStep("security");
});
document.querySelector("[data-trader-google]")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const original = button.innerHTML;
  button.disabled = true;
  button.textContent = "Connecting to Google…";
  try {
    const result = await firebaseAuth.signInWithPopup(googleProvider);
    const user = result.user;
    if (user.displayName) traderRegistrationForm.elements.fullName.value = user.displayName;
    if (user.email) traderRegistrationForm.elements.email.value = user.email;
    await firebaseAuth.signOut();
    traderNote.textContent = "Your Google name and email have been filled in. Select your gender, then continue.";
    if (traderRegistrationForm.checkValidity()) showTraderStep("security");
    else traderRegistrationForm.elements.gender.focus();
  } catch (error) {
    traderNote.textContent = error.code === "auth/popup-closed-by-user" ? "Google sign-in was cancelled." : (error.message || "Google sign-in could not be completed.");
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
});
document.querySelector("[data-trader-back-identity]")?.addEventListener("click", () => showTraderStep("identity"));
document.querySelector("[data-trader-back-security]")?.addEventListener("click", () => showTraderStep("security"));
traderSecurityForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!traderRegistrationForm?.reportValidity() || !traderSecurityForm.reportValidity()) return;
  const fullName = String(traderRegistrationForm.elements.fullName.value || "").trim();
  const email = String(traderRegistrationForm.elements.email.value || "").trim().toLowerCase();
  const gender = String(traderRegistrationForm.elements.gender.value || "");
  const phoneInput = String(traderSecurityForm.elements.phone.value || "");
  const chairpersonEmail = String(traderSecurityForm.elements.chairpersonEmail.value || "").trim().toLowerCase();
  const password = String(traderSecurityForm.elements.password.value || "");
  const confirmPassword = String(traderSecurityForm.elements.confirmPassword.value || "");
  const submit = document.querySelector("[data-trader-submit]");
  if (email === chairpersonEmail) { traderSecurityNote.textContent = "Use your own email address, not the chairperson's account email."; return; }
  if (password.length < 8) { traderSecurityNote.textContent = "Use a password with at least 8 characters."; return; }
  if (password !== confirmPassword) { traderSecurityNote.textContent = "The passwords do not match."; traderSecurityForm.elements.confirmPassword.focus(); return; }
  let phone;
  try { phone = normalizeTraderPhone(phoneInput); }
  catch (error) { traderSecurityNote.textContent = error.message; return; }
  if (submit) { submit.disabled = true; submit.textContent = "Checking store…"; }
  try {
    const store = await lookupTraderStore(chairpersonEmail);
    if (!store) throw new Error("The chairperson email was not found in MTMM. Correct it before continuing.");
    if (submit) submit.textContent = "Sending SMS code…";
    if (!traderRecaptchaVerifier) {
      traderRecaptchaVerifier = new firebase.auth.RecaptchaVerifier("trader-recaptcha", { size: "normal" });
      await traderRecaptchaVerifier.render();
    }
    const provider = new firebase.auth.PhoneAuthProvider();
    traderPhoneVerificationId = await provider.verifyPhoneNumber(phone, traderRecaptchaVerifier);
    traderSecurityForm.dataset.phone = phone;
    traderSecurityForm.dataset.storeName = store.name || "your store";
    const phoneDisplay = document.querySelector("[data-trader-phone-display]");
    if (phoneDisplay) phoneDisplay.textContent = phone;
    if (traderOtpForm?.elements.otpCode) traderOtpForm.elements.otpCode.value = "";
    showTraderStep("otp");
    traderOtpForm?.elements.otpCode?.focus();
    if (traderOtpNote) traderOtpNote.textContent = "A code was sent to " + phone + ". Enter the 6 digits to create your account.";
  } catch (error) {
    traderSecurityNote.textContent = error.message || "We could not send the verification code. Please try again.";
    if (error.code === "auth/too-many-requests") traderSecurityNote.textContent = "Too many SMS attempts. Please wait before requesting another code.";
    if (traderRecaptchaVerifier && !traderPhoneVerificationId) {
      try { traderRecaptchaVerifier.clear(); } catch {}
      traderRecaptchaVerifier = null;
    }
  } finally {
    if (submit) { submit.disabled = false; submit.textContent = "Verify phone number →"; }
  }
});
traderOtpForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!traderOtpForm.reportValidity()) return;
  const code = String(traderOtpForm.elements.otpCode.value || "").trim();
  if (!/^\d{6}$/.test(code)) { traderOtpNote.textContent = "Enter the 6-digit SMS verification code."; return; }
  const button = document.querySelector("[data-trader-confirm]");
  if (button) { button.disabled = true; button.textContent = "Verifying…"; }
  try {
    const fullName = String(traderRegistrationForm.elements.fullName.value || "").trim();
    const email = String(traderRegistrationForm.elements.email.value || "").trim().toLowerCase();
    const gender = String(traderRegistrationForm.elements.gender.value || "");
    const chairpersonEmail = String(traderSecurityForm.elements.chairpersonEmail.value || "").trim().toLowerCase();
    const phone = traderSecurityForm.dataset.phone || normalizeTraderPhone(traderSecurityForm.elements.phone.value);
    const password = String(traderSecurityForm.elements.password.value || "");
    if (!traderPhoneIdentityLinked) {
      const phoneCredential = firebase.auth.PhoneAuthProvider.credential(traderPhoneVerificationId, code);
      const phoneResult = await firebaseAuth.signInWithCredential(phoneCredential);
      const emailCredential = firebase.auth.EmailAuthProvider.credential(email, password);
      try {
        await phoneResult.user.linkWithCredential(emailCredential);
      } catch (linkError) {
        try { await phoneResult.user.delete(); } catch {}
        await firebaseAuth.signOut();
        if (linkError.code === "auth/email-already-in-use" || linkError.code === "auth/credential-already-in-use") {
          throw new Error("That email is already connected to another Firebase account. Please log in to that account instead.");
        }
        throw linkError;
      }
      traderPhoneIdentityLinked = true;
    }
    const signedInTrader = firebaseAuth.currentUser;
    if (!signedInTrader || normalizeTraderPhone(signedInTrader.phoneNumber || "") !== phone) {
      throw new Error("Your verified phone session expired. Please request a new SMS code.");
    }
    await signedInTrader.getIdToken(true);
    const request = await mtmmApi("trader-requests", {
      method: "POST",
      body: JSON.stringify({ fullName, email, gender, phone, chairpersonEmail })
    });
    currentProfile = {
      user: request.user,
      membershipStatus: "pending",
      store: request.store
    };
    updateMarketIdentity(currentProfile);
    const welcomeName = document.querySelector("[data-trader-welcome-name]");
    if (welcomeName) welcomeName.textContent = fullName;
    traderRegistrationComplete = true;
    traderPhoneVerificationId = "";
    traderPhoneIdentityLinked = false;
    showTraderStep("welcome");
  } catch (error) {
    traderOtpNote.textContent = error.code === "auth/invalid-verification-code"
      ? "That code is incorrect. Check the SMS and try again."
      : (error.message || "Your trader account could not be created. Please try again.");
    if (error.code === "auth/too-many-requests") traderOtpNote.textContent = "Too many attempts. Wait a moment before trying again.";
  } finally {
    if (button) { button.disabled = false; button.textContent = "Verify and create account →"; }
  }
});
document.querySelector("[data-trader-enter-market]")?.addEventListener("click", () => {
  if (currentProfile) updateMarketIdentity(currentProfile);
  showView("market");
});
document.querySelector("[data-trader-login]")?.addEventListener("click", () => {
  chooseLoginRole("trader");
  showView("login");
});


async function uploadProfilePhoto(kind, dataUrl) {
  return await mtmmApi("media/upload", {
    method: "POST",
    body: JSON.stringify({ kind, dataUrl })
  });
}

async function loadSavedPhotos() {
  const loadImage = async (kind) => {
    const response = await fetch("/api/media/" + kind, { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) return;
    const blob = await response.blob();
    const imageUrl = URL.createObjectURL(blob);
    if (kind === "store") {
      const cover = document.querySelector(".dashboard-store-cover");
      if (cover) cover.style.backgroundImage = 'linear-gradient(90deg,rgba(8,20,14,.82),rgba(8,20,14,.42)),url("' + imageUrl + '")';
      const setupPhoto = document.querySelector(".store-setup-photo");
      if (setupPhoto) setupPhoto.style.backgroundImage = 'url("' + imageUrl + '")';
    } else {
      const photo = document.querySelector("[data-dashboard-chair-photo]");
      const initials = document.querySelector("[data-chair-initials]");
      if (photo) {
        photo.src = imageUrl;
        photo.hidden = false;
      }
      if (initials) initials.hidden = true;
    }
  };
  await Promise.allSettled([loadImage("store"), loadImage("chair")]);
}

function applyMemberProfile(profile) {
  currentProfile = profile;
  const user = profile.user || {};
  const store = profile.store || {};
  const name = user.fullName || "MTMM member";
  const heading = document.querySelector("[data-member-home-title]");
  const storeLabel = document.querySelector("[data-member-home-store]");
  const role = document.querySelector("[data-member-home-role]");
  if (heading) heading.textContent = "Welcome, " + name;
  if (storeLabel) storeLabel.textContent = [store.name, store.location].filter(Boolean).join(" · ");
  if (role) role.textContent = user.role === "trader" ? "TRADER ACCOUNT" : "COMMITTEE MEMBER";
  const accountName = document.querySelector("[data-member-account-name]");
  const accountRole = document.querySelector("[data-member-account-role]");
  const accountStore = document.querySelector("[data-member-account-store]");
  const accountLocation = document.querySelector("[data-member-account-location]");
  const accountRoleTag = document.querySelector("[data-member-account-role-tag]");
  const initials = name.split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase() || "MT";
  if (accountName) accountName.textContent = name;
  if (accountRole) accountRole.textContent = user.role === "trader" ? "TRADER ACCOUNT" : "COMMITTEE MEMBER ACCOUNT";
  if (accountStore) accountStore.textContent = store.name || "Your store";
  if (accountLocation) accountLocation.textContent = store.location || "";
  if (accountRoleTag) accountRoleTag.textContent = user.role === "trader" ? "Trader" : "Committee member";
  const initialsNode = document.querySelector("[data-member-profile-initials]");
  if (initialsNode) initialsNode.textContent = initials;
  updateMarketIdentity(profile);
}
function updateMarketIdentity(profile) {
  const user = profile?.user || {};
  const name = user.fullName || "MTMM member";
  const greeting = document.querySelector("[data-market-greeting]");
  const avatar = document.querySelector("[data-market-avatar]");
  if (greeting) greeting.textContent = "Hello, " + name.split(/\s+/)[0];
  if (avatar) avatar.textContent = name.split(/\s+/).slice(0,2).map(part => part[0] || "").join("").toUpperCase();
}
async function openAccountFromMarket(profileOverride) {
  if (profileOverride) currentProfile = profileOverride;
  if (!currentProfile) return;
  if (currentProfile.user?.role === "chairperson") {
    applyChairpersonProfile(currentProfile);
    showView("chair-dashboard");
    await loadSavedPhotos();
    await loadStoreMembers();
  } else {
    applyMemberProfile(currentProfile);
    showView("member-account");
    await loadMemberAccountPhotos();
  }
}
function applyChairpersonProfile(profile) {
  currentProfile = profile;
  const user = profile.user || {};
  const store = profile.store || {};
  const gender = String(user.gender || "male").toLowerCase();
  const chairName = user.fullName || "Chairperson";
  const storeName = store.name || "Your store";
  const location = store.location || "";
  const title = document.querySelector("[data-chair-title]");
  const storeLabel = document.querySelector("[data-dashboard-store]");
  const locationLabel = document.querySelector("[data-dashboard-location]");
  const chairLabel = document.querySelector("[data-dashboard-chair]");
  if (title) title.textContent = gender === "female" ? "MRS CHAIRPERSON" : "MR CHAIRMAN";
  if (storeLabel) storeLabel.textContent = storeName;
  if (locationLabel) locationLabel.textContent = location;
  if (chairLabel) chairLabel.textContent = chairName;
  const initials = document.querySelector("[data-chair-initials]");
  if (initials) initials.textContent = chairName.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const cover = document.querySelector(".dashboard-store-cover");
  if (storePhotoData && cover) cover.style.backgroundImage = 'linear-gradient(90deg,rgba(8,20,14,.82),rgba(8,20,14,.42)),url("' + storePhotoData + '")';
  const chairPhoto = document.querySelector("[data-dashboard-chair-photo]");
  if (chairPhotoData && chairPhoto) {
    chairPhoto.src = chairPhotoData;
    chairPhoto.hidden = false;
    if (initials) initials.hidden = true;
  }
  const welcome = document.querySelector(".dashboard-welcome span:last-of-type");
  if (welcome) welcome.textContent = "SIGNED IN · " + (user.role || "CHAIRPERSON").toUpperCase();
}

if (storeForm) {
  storeForm.noValidate = true;
  storeForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const requiredChairFields = [
      document.querySelector("#chair-name"),
      document.querySelector("#chair-phone"),
      document.querySelector("#chair-gender"),
      document.querySelector("#chair-email"),
      ...(firebaseAuth.currentUser ? [] : [document.querySelector("#chair-password")])
    ];
    const invalidField = requiredChairFields.find((field) => !field || !field.value.trim() || !field.checkValidity());
    const note = document.querySelector("[data-store-note]");
    if (invalidField) {
      if (note) note.textContent = "Please complete all chairperson details with a valid email address.";
      invalidField?.reportValidity();
      invalidField?.focus();
      return;
    }
    const data = new FormData(storeForm);
    const password = String(data.get("password") || "");
    const chairEmail = String(data.get("chairEmail") || "").trim().toLowerCase();
    if (!firebaseAuth.currentUser && password.length < 8) {
      if (note) note.textContent = "Please use at least 8 characters for your password, or continue with Google.";
      document.querySelector("#chair-password").focus();
      return;
    }
    if (firebaseAuth.currentUser && String(firebaseAuth.currentUser.email || "").toLowerCase() !== chairEmail) {
      if (note) note.textContent = "The signed-in Firebase account does not match the chairperson email.";
      return;
    }
    const submitButton = storeForm.querySelector('button[type="submit"]');
    const originalLabel = submitButton?.textContent || "Create store account";
    if (submitButton) { submitButton.disabled = true; submitButton.textContent = "Creating secure account…"; }
    if (note) note.textContent = "Creating your store and chairperson account securely…";
    try {
      if (!firebaseAuth.currentUser) await firebaseAuth.createUserWithEmailAndPassword(chairEmail, password);
      const profile = await mtmmApi("register", {
        method: "POST",
        body: JSON.stringify({
          storeName: String(data.get("storeName") || "").trim(),
          location: String(data.get("location") || "").trim(),
          chairName: String(data.get("chairName") || "").trim(),
          chairPhone: String(data.get("chairPhone") || "").trim(),
          chairGender: String(data.get("chairGender") || ""),
          chairEmail
        })
      });
      applyChairpersonProfile(profile);
      updateMarketIdentity(profile);
      showView("market");
      if (note) note.textContent = "Your store and chairperson account have been created. Keep your login details safe.";
      const previewNote = document.querySelector(".dashboard-preview-note");
      const photoErrors = [];
      if (storePhotoData) {
        try { await uploadProfilePhoto("store", storePhotoData); }
        catch (error) { photoErrors.push("store photo: " + error.message); }
      }
      if (chairPhotoData) {
        try { await uploadProfilePhoto("chair", chairPhotoData); }
        catch (error) { photoErrors.push("chairperson photo: " + error.message); }
      }
      await loadSavedPhotos();
      if (previewNote) previewNote.textContent = photoErrors.length
        ? "Your account is saved, but " + photoErrors.join("; ") + ". You can retry the photo later."
        : (storePhotoData || chairPhotoData)
          ? "Your account and selected photos are saved securely. Photos will remain available when you sign in on another device."
          : "Your store account is now connected to MTMM.";
      storeForm.reset();
      storePhotoData = "";
      chairPhotoData = "";
    } catch (error) {
      if (note) note.textContent = error.message || "Your account could not be created. Please try again.";
    } finally {
      if (submitButton) { submitButton.disabled = false; submitButton.textContent = originalLabel; }
    }
  });
}

let onboardingRole = "trader";
const committeeMembers = [];
const TRADER_STORAGE_KEY = "mtmm-traders-preview-v1";
function loadSavedTraders() {
  try {
    const saved = JSON.parse(localStorage.getItem(TRADER_STORAGE_KEY) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}
const traders = loadSavedTraders();
function saveTraders() {
  try {
    const stored = traders.map((trader) => ({
      ...trader,
      messages: (trader.messages || []).map((message) =>
        message.type === "voice" ? {type:"voice",unavailable:true} : message
      )
    }));
    localStorage.setItem(TRADER_STORAGE_KEY, JSON.stringify(stored));
    return true;
  } catch {
    const note = document.querySelector(".dashboard-preview-note");
    if (note) note.textContent = "Trader details could not be saved on this device. The browser may be out of storage.";
    return false;
  }
}
let returnToTradersAfterSave = false;
let memberPhotoData = "";
const committeeFields = document.querySelector("[data-committee-fields]");
const memberPhotoField = document.querySelector("[data-member-photo-field]");
const memberPositionInput = document.querySelector("#member-position");
const memberCameraInput = document.querySelector("#member-camera");
const memberFileInput = document.querySelector("#member-file");
const memberPhotoPreview = document.querySelector("[data-member-photo-preview]");
function setMemberPhoto(fileInput) {
  const file = fileInput?.files?.[0];
  if (!file) return;
  prepareImage(file, 640).then((image) => {
    memberPhotoData = image;
    memberPhotoPreview.querySelector("img").src = image;
    memberPhotoPreview.hidden = false;
    document.querySelector("[data-member-photo-name]").textContent = file.name || "Camera photo";
    if (memberCameraInput !== fileInput) memberCameraInput.value = "";
    if (memberFileInput !== fileInput) memberFileInput.value = "";
  }).catch((error) => {
    const note = document.querySelector(".dashboard-preview-note");
    if (note) note.textContent = error.message || "Could not use that photo. Please try again.";
  });
}
[memberCameraInput, memberFileInput].forEach((input) => input?.addEventListener("change", () => setMemberPhoto(input)));

function openOnboardingForm(role) {
  onboardingRole = role;
  document.querySelector("[data-onboard-title]").textContent = role === "committee" ? "Add committee member" : "Add trader";
  const submitButton = document.querySelector("[data-onboard-submit]");
  if (submitButton) submitButton.textContent = role === "committee" ? "Add committee member" : "Add trader";
  committeeFields.hidden = role !== "committee";
  memberPhotoField.hidden = false;
  memberPositionInput.required = role === "committee";
  memberPhotoData = "";
  memberPhotoPreview.hidden = true;
  document.querySelector("[data-onboard-panel]").hidden = false;
  showView("chair-dashboard");
  (role === "committee" ? memberPositionInput : document.querySelector("#member-name")).focus();
}
document.querySelector("[data-dashboard-action='trader']")?.addEventListener("click", () => {
  renderTraders();
  document.querySelector("[data-trader-chat]").hidden = true;
  showView("traders-page");
});
document.querySelector("[data-open-add-trader]")?.addEventListener("click", () => {
  returnToTradersAfterSave = false;
  openOnboardingForm("trader");
});
document.querySelector("[data-trader-add]")?.addEventListener("click", () => {
  returnToTradersAfterSave = true;
  openOnboardingForm("trader");
});
document.querySelector("[data-open-add-committee]")?.addEventListener("click", () => openOnboardingForm("committee"));
document.querySelector("[data-dashboard-activity]")?.addEventListener("click", async () => {
  showView("activity-page");
  renderActivity();
  try { await loadTraderRequests(); }
  catch (error) {
    const note = document.querySelector(".activity-preview-note");
    if (note) note.textContent = error.message || "Trader requests could not be loaded.";
  }
});
const onboardingForm = document.querySelector("[data-onboard-form]");
if (onboardingForm) {
  onboardingForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = onboardingForm.elements.memberName.value.trim();
    const phone = onboardingForm.elements.memberPhone.value.trim();
    const email = onboardingForm.elements.memberEmail.value.trim().toLowerCase();
    const gender = onboardingForm.elements.memberGender.value;
    const position = onboardingForm.elements.memberPosition.value.trim();
    const note = document.querySelector(".dashboard-preview-note");
    if (!name || !phone || !email || !gender || (onboardingRole === "committee" && !position)) {
      if (note) note.textContent = onboardingRole === "committee"
        ? "Please complete the position, full name, phone, email and gender."
        : "Please complete the trader's full name, phone, email and gender.";
      return;
    }
    const submit = onboardingForm.querySelector('[data-onboard-submit]');
    if (submit) { submit.disabled = true; submit.textContent = "Sending invitation…"; }
    try {
      const result = await mtmmApi("members/invite", {
        method: "POST",
        body: JSON.stringify({ name, phone, email, gender, role: onboardingRole === "committee" ? "committee_member" : "trader", position })
      });
      onboardingForm.reset();
      memberPhotoData = "";
      memberPhotoPreview.hidden = true;
      document.querySelector("[data-onboard-panel]").hidden = true;
      if (note) note.textContent = "Invitation saved for " + result.member.email + ". They must create their own password and verify their email before joining this store.";
      await loadStoreMembers();
      if (onboardingRole === "committee") showView("committee-page");
      else if (returnToTradersAfterSave) { returnToTradersAfterSave = false; showView("traders-page"); }
    } catch (error) {
      if (note) note.textContent = error.message || "The invitation could not be saved.";
    } finally {
      if (submit) { submit.disabled = false; submit.textContent = onboardingRole === "committee" ? "Add committee member" : "Add trader"; }
    }
  });
}
const cancelOnboarding = document.querySelector("[data-onboard-cancel]");
if (cancelOnboarding) cancelOnboarding.addEventListener("click", () => {
  document.querySelector("[data-onboard-panel]").hidden = true;
  onboardingForm.reset();
  memberPhotoData = "";
  memberPhotoPreview.hidden = true;
});


async function loadStoreMembers() {
  const result = await mtmmApi("members");
  committeeMembers.splice(0, committeeMembers.length, ...result.members.filter((m) => m.role === "committee_member"));
  traders.splice(0, traders.length, ...result.members.filter((m) => m.role === "trader"));
  renderCommitteeMembers();
  renderTraders();
  if (!memberRefreshTimer && firebaseAuth.currentUser) {
    memberRefreshTimer = setInterval(async () => {
      if (!firebaseAuth.currentUser) return;
      try {
        const latest = await mtmmApi("members");
        committeeMembers.splice(0, committeeMembers.length, ...latest.members.filter((m) => m.role === "committee_member"));
        traders.splice(0, traders.length, ...latest.members.filter((m) => m.role === "trader"));
        renderCommitteeMembers();
        renderTraders();
      } catch {}
    }, 45000);
  }
}

function renderCommitteeMembers() {
  const list = document.querySelector("[data-committee-page-list]");
  const empty = document.querySelector("[data-committee-empty]");
  if (!list) return;
  list.querySelectorAll(".committee-member-card").forEach((node) => node.remove());
  if (empty) empty.hidden = committeeMembers.length > 0;
  committeeMembers.forEach((member) => {
    const card = document.createElement("article");
    card.className = "committee-member-card";
    const avatar = document.createElement("img");
    avatar.className = "committee-member-avatar";
    avatar.src = member.photo || "";
    avatar.alt = member.name;
    avatar.hidden = !member.photo;
    const details = document.createElement("div");
    details.className = "committee-member-details";
    const name = document.createElement("strong");
    name.textContent = member.name;
    const position = document.createElement("span");
    position.textContent = member.position || (member.status === "invited" ? "Invitation pending" : "Committee member");
    const phone = document.createElement("small");
    phone.textContent = member.phone + " · " + member.email;
    details.append(name, position, phone);
    const status = document.createElement("span");
    status.className = "presence-pill " + (member.online ? "is-online" : "is-offline");
    status.textContent = member.status === "invited" ? "Pending" : (member.online ? "Online" : "Offline");
    const message = document.createElement("button");
    message.type = "button";
    message.className = "member-message-open";
    message.textContent = "Message";
    message.addEventListener("click", () => openCommitteeChat(member.id));
    card.append(avatar, details, status, message);
    list.append(card);
  });
}
function renderTraders() {
  const list = document.querySelector("[data-trader-page-list]");
  const empty = document.querySelector("[data-trader-empty]");
  if (!list) return;
  list.querySelectorAll(".trader-member-card").forEach((node) => node.remove());
  if (empty) empty.hidden = traders.length > 0;
  traders.forEach((trader) => {
    const card = document.createElement("article");
    card.className = "committee-member-card trader-member-card";
    const avatar = document.createElement("img");
    avatar.className = "committee-member-avatar";
    avatar.src = trader.photo || "";
    avatar.alt = trader.name + " profile";
    avatar.hidden = !trader.photo;
    const details = document.createElement("div");
    details.className = "committee-member-details";
    const name = document.createElement("strong");
    name.textContent = trader.name;
    const phone = document.createElement("small");
    phone.textContent = trader.phone + " · " + trader.email;
    details.append(name, phone);
    const status = document.createElement("span");
    status.className = "presence-pill " + (trader.online ? "is-online" : "is-offline");
    status.textContent = trader.status === "invited" ? "Pending" : (trader.online ? "Online" : "Offline");
    const message = document.createElement("button");
    message.type = "button";
    message.className = "member-message-open";
    message.textContent = "Message";
    message.addEventListener("click", () => openTraderChat(trader.id));
    card.append(avatar, details, status, message);
    list.append(card);
  });
}
const ACTIVITY_STORAGE_KEY = "mtmm-activity-preview-v1";
function loadActivityRecords() {
  try {
    const saved = JSON.parse(localStorage.getItem(ACTIVITY_STORAGE_KEY) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}
const activityRecords = loadActivityRecords();
function recordActivity(record) {
  activityRecords.unshift({...record, id:"activity-" + Date.now() + "-" + activityRecords.length, createdAt:Date.now()});
  activityRecords.splice(100);
  try { localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(activityRecords)); } catch {}
  renderActivity();
}
const traderRequests = [];
function renderActivity() {
  const list = document.querySelector("[data-activity-list]");
  const empty = document.querySelector("[data-activity-empty]");
  if (!list) return;
  list.querySelectorAll(".activity-card").forEach((item) => item.remove());
  if (empty) empty.hidden = activityRecords.length + traderRequests.length > 0;
  activityRecords.forEach((record) => {
    const card = document.createElement("article");
    card.className = "activity-card";
    const icon = document.createElement("span");
    icon.className = "activity-card-icon " + (record.kind === "instruction" ? "is-instruction" : "is-message");
    icon.textContent = record.kind === "instruction" ? "↗" : "✉";
    const body = document.createElement("div");
    body.className = "activity-card-body";
    const top = document.createElement("div");
    top.className = "activity-card-top";
    const title = document.createElement("strong");
    title.textContent = record.title || (record.kind === "instruction" ? "Instruction sent" : "Message update");
    const type = document.createElement("span");
    type.textContent = record.kind === "instruction" ? "INSTRUCTION" : (record.direction === "incoming" ? "RECEIVED MESSAGE" : "MESSAGE");
    top.append(title, type);
    const detail = document.createElement("p");
    detail.textContent = record.detail || "";
    const meta = document.createElement("small");
    const audience = record.audience || record.from || record.recipient || "Store";
    const date = new Date(record.createdAt || Date.now()).toLocaleString();
    meta.textContent = audience + " · " + date;
    body.append(top, detail, meta);
    card.append(icon, body);
    list.append(card);
  });
  traderRequests.forEach((request) => {
    const card = document.createElement("article");
    card.className = "activity-card trader-request-card";
    const icon = document.createElement("span");
    icon.className = "activity-card-icon is-message";
    icon.textContent = "＋";
    const body = document.createElement("div");
    body.className = "activity-card-body";
    const top = document.createElement("div");
    top.className = "activity-card-top";
    const title = document.createElement("strong");
    title.textContent = "Confirm trader membership";
    const type = document.createElement("span");
    type.textContent = "TRADER REQUEST";
    top.append(title, type);
    const detail = document.createElement("p");
    detail.textContent = request.fullName + " (" + request.email + ") wants to join your store. Phone verified: " + request.phone + ".";
    const meta = document.createElement("small");
    meta.textContent = "Received " + new Date(request.createdAt).toLocaleString();
    const actions = document.createElement("div");
    actions.className = "trader-request-actions";
    const approve = document.createElement("button");
    approve.type = "button";
    approve.textContent = "Confirm trader";
    approve.dataset.traderRequestDecision = "approve";
    approve.dataset.traderRequestId = request.id;
    const reject = document.createElement("button");
    reject.type = "button";
    reject.textContent = "Reject";
    reject.dataset.traderRequestDecision = "reject";
    reject.dataset.traderRequestId = request.id;
    actions.append(approve, reject);
    body.append(top, detail, meta, actions);
    card.append(icon, body);
    list.append(card);
  });
}
async function loadTraderRequests() {
  const result = await mtmmApi("trader-requests");
  traderRequests.splice(0, traderRequests.length, ...(result.requests || []));
  renderActivity();
  return traderRequests;
}
document.querySelector("[data-activity-list]")?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-trader-request-decision]");
  if (!button || button.disabled) return;
  const decision = button.dataset.traderRequestDecision;
  const id = button.dataset.traderRequestId;
  const card = button.closest(".activity-card");
  card?.querySelectorAll("button").forEach((item) => { item.disabled = true; });
  try {
    const result = await mtmmApi("trader-requests/" + encodeURIComponent(id) + "/decision", {
      method: "POST",
      body: JSON.stringify({ decision })
    });
    const note = document.querySelector(".activity-preview-note");
    if (note) note.textContent = decision === "approve"
      ? result.member.fullName + " is now an approved trader in your store."
      : "The trader membership request was rejected.";
    await Promise.all([loadTraderRequests(), loadStoreMembers()]);
  } catch (error) {
    const note = document.querySelector(".activity-preview-note");
    if (note) note.textContent = error.message || "The trader request could not be updated.";
    card?.querySelectorAll("button").forEach((item) => { item.disabled = false; });
  }
});
let activeTrader = null;
function openTraderChat(traderId) {
  const trader = traders.find((item) => item.id === traderId);
  if (!trader) return;
  activeTrader = trader;
  document.querySelector("[data-trader-chat]").hidden = false;
  document.querySelector("[data-trader-chat-name]").textContent = trader.name;
  document.querySelector("[data-trader-chat-phone]").textContent = trader.phone;
  const avatar = document.querySelector("[data-trader-chat-avatar]");
  avatar.src = trader.photo;
  avatar.hidden = false;
  document.querySelector("[data-trader-chat-initials]").hidden = true;
  renderTraderMessages();
}
function renderTraderMessages() {
  const feed = document.querySelector("[data-trader-message-list]");
  if (!feed || !activeTrader) return;
  feed.replaceChildren();
  if (!activeTrader.messages.length) {
    const empty = document.createElement("p");
    empty.className = "committee-chat-empty";
    empty.textContent = "No messages yet. Start a conversation with " + activeTrader.name + ".";
    feed.append(empty);
    return;
  }
  activeTrader.messages.forEach((message) => {
    const bubble = document.createElement("div");
    bubble.className = "committee-message-bubble";
    if (message.type === "voice" && message.url) {
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.src = message.url;
      bubble.append(audio);
      const label = document.createElement("small");
      label.textContent = "Voice note · local preview";
      bubble.append(label);
    } else if (message.type === "text") {
      bubble.textContent = message.text;
    } else {
      bubble.textContent = "Voice note recorded in an earlier session is not available offline.";
    }
    feed.append(bubble);
  });
  feed.scrollTop = feed.scrollHeight;
}
function openCommitteeChat(memberId) {
  const member = committeeMembers.find((item) => item.id === memberId);
  if (!member) return;
  activeCommitteeMember = member;
  document.querySelector("[data-committee-chat]").hidden = false;
  document.querySelector("[data-chat-name]").textContent = member.name;
  document.querySelector("[data-chat-position]").textContent = member.position + " · " + member.phone;
  const avatar = document.querySelector("[data-chat-avatar]");
  avatar.src = member.photo;
  avatar.hidden = false;
  document.querySelector("[data-chat-initials]").hidden = true;
  document.querySelector("[data-chat-status]").textContent = "Offline";
  renderCommitteeMessages();
}
let activeCommitteeMember = null;
function renderCommitteeMessages() {
  const feed = document.querySelector("[data-message-list]");
  if (!feed || !activeCommitteeMember) return;
  feed.replaceChildren();
  if (!activeCommitteeMember.messages.length) {
    const empty = document.createElement("p");
    empty.className = "committee-chat-empty";
    empty.textContent = "No messages yet. Start a conversation with " + activeCommitteeMember.name + ".";
    feed.append(empty);
    return;
  }
  activeCommitteeMember.messages.forEach((message) => {
    const bubble = document.createElement("div");
    bubble.className = "committee-message-bubble";
    if (message.type === "voice") {
      const audio = document.createElement("audio");
      audio.controls = true;
      audio.src = message.url;
      bubble.append(audio);
      const label = document.createElement("small");
      label.textContent = "Voice note · Chairperson preview";
      bubble.append(label);
    } else {
      bubble.textContent = message.text;
    }
    feed.append(bubble);
  });
  feed.scrollTop = feed.scrollHeight;
}
document.querySelector("[data-open-committee]")?.addEventListener("click", () => {
  renderCommitteeMembers();
  document.querySelector("[data-committee-chat]").hidden = true;
  showView("committee-page");
});
document.querySelector("[data-committee-add]")?.addEventListener("click", () => openOnboardingForm("committee"));
document.querySelector("[data-chat-back]")?.addEventListener("click", () => {
  document.querySelector("[data-committee-chat]").hidden = true;
});
document.querySelector("[data-message-form]")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const field = event.currentTarget.elements.message;
  const value = field.value.trim();
  if (!value || !activeCommitteeMember) return;
  activeCommitteeMember.messages.push({type:"text",text:value});
  recordActivity({kind:"message",direction:"outgoing",title:"Message sent to " + activeCommitteeMember.name,detail:value,recipient:"Committee · " + activeCommitteeMember.name});
  field.value = "";
  renderCommitteeMessages();
});
let voiceRecorder = null;
let voiceChunks = [];
let voiceStream = null;
document.querySelector("[data-voice-record]")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const note = document.querySelector("[data-voice-note]");
  if (!activeCommitteeMember) {
    note.textContent = "Open a committee member conversation before recording.";
    return;
  }
  if (voiceRecorder?.state === "recording") {
    voiceRecorder.stop();
    button.textContent = "● Record voice";
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    note.textContent = "Voice recording is not supported by this browser.";
    return;
  }
  try {
    voiceStream = await navigator.mediaDevices.getUserMedia({audio:true});
    voiceChunks = [];
    voiceRecorder = new MediaRecorder(voiceStream);
    voiceRecorder.ondataavailable = (part) => { if (part.data.size) voiceChunks.push(part.data); };
    voiceRecorder.onstop = () => {
      const blob = new Blob(voiceChunks, {type:voiceRecorder.mimeType || "audio/webm"});
      const url = URL.createObjectURL(blob);
      activeCommitteeMember.messages.push({type:"voice",url});
      recordActivity({kind:"message",direction:"outgoing",title:"Voice message sent to " + activeCommitteeMember.name,detail:"A voice note was recorded in the chairperson's local preview.",recipient:"Committee · " + activeCommitteeMember.name});
      renderCommitteeMessages();
      voiceStream?.getTracks().forEach((track) => track.stop());
      voiceStream = null;
      note.textContent = "Voice note added to this local conversation preview. It has not been delivered.";
    };
    voiceRecorder.start();
    button.textContent = "■ Stop recording";
    note.textContent = "Recording… tap Stop recording when you are finished.";
  } catch (error) {
    note.textContent = "Microphone permission is needed to record a voice note.";
  }
});

document.querySelector("[data-trader-chat-back]")?.addEventListener("click", () => {
  document.querySelector("[data-trader-chat]").hidden = true;
});
document.querySelector("[data-trader-message-form]")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const field = event.currentTarget.elements.message;
  const value = field.value.trim();
  if (!value || !activeTrader) return;
  activeTrader.messages.push({type:"text",text:value});
  recordActivity({kind:"message",direction:"outgoing",title:"Message sent to " + activeTrader.name,detail:value,recipient:"Trader · " + activeTrader.name});
  saveTraders();
  field.value = "";
  renderTraderMessages();
});
let traderVoiceRecorder = null;
let traderVoiceChunks = [];
let traderVoiceStream = null;
document.querySelector("[data-trader-voice-record]")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const note = document.querySelector("[data-trader-voice-note]");
  if (!activeTrader) { note.textContent = "Open a trader conversation before recording."; return; }
  if (traderVoiceRecorder?.state === "recording") {
    traderVoiceRecorder.stop();
    button.textContent = "● Record voice";
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    note.textContent = "Voice recording is not supported by this browser.";
    return;
  }
  try {
    traderVoiceStream = await navigator.mediaDevices.getUserMedia({audio:true});
    traderVoiceChunks = [];
    traderVoiceRecorder = new MediaRecorder(traderVoiceStream);
    traderVoiceRecorder.ondataavailable = (part) => { if (part.data.size) traderVoiceChunks.push(part.data); };
    traderVoiceRecorder.onstop = () => {
      const blob = new Blob(traderVoiceChunks, {type:traderVoiceRecorder.mimeType || "audio/webm"});
      const url = URL.createObjectURL(blob);
      activeTrader.messages.push({type:"voice",url});
      recordActivity({kind:"message",direction:"outgoing",title:"Voice message sent to " + activeTrader.name,detail:"A voice note was recorded in the chairperson's local preview.",recipient:"Trader · " + activeTrader.name});
      renderTraderMessages();
      traderVoiceStream?.getTracks().forEach((track) => track.stop());
      traderVoiceStream = null;
      note.textContent = "Voice note added to this device preview. It has not been delivered or saved permanently.";
    };
    traderVoiceRecorder.start();
    button.textContent = "■ Stop recording";
    note.textContent = "Recording… tap Stop recording when finished.";
  } catch {
    note.textContent = "Microphone permission is needed to record a voice note.";
  }
});

const dashboardStorePhotoInput = document.querySelector("#dashboard-store-photo");
dashboardStorePhotoInput?.addEventListener("change", async () => {
  const file = dashboardStorePhotoInput.files?.[0];
  if (!file) return;
  const note = document.querySelector(".dashboard-preview-note");
  try {
    storePhotoData = await prepareImage(file, 1600);
    const cover = document.querySelector(".dashboard-store-cover");
    if (cover) cover.style.backgroundImage = 'linear-gradient(90deg,rgba(8,20,14,.82),rgba(8,20,14,.42)),url("' + storePhotoData + '")';
    await uploadProfilePhoto("store", storePhotoData);
    if (note) note.textContent = "Your store photo has been saved securely.";
  } catch (error) {
    if (note) note.textContent = error.message || "The store photo could not be saved.";
  }
  dashboardStorePhotoInput.value = "";
});

const chairPhotoTrigger = document.querySelector("[data-chair-photo-trigger]");
const chairPhotoOptions = document.querySelector("[data-chair-photo-options]");
const chairAccountOptions = document.querySelector("[data-chair-account-options]");
const openChairPhotoOptions = () => { if (chairPhotoOptions) chairPhotoOptions.hidden = false; };
const openChairAccountOptions = () => { if (chairAccountOptions) chairAccountOptions.hidden = false; };
chairPhotoTrigger?.addEventListener("click", (event) => {
  if (event.detail >= 2) openChairAccountOptions();
});
chairPhotoTrigger?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") openChairAccountOptions();
});
document.querySelector("[data-chair-account-close]")?.addEventListener("click", () => { chairAccountOptions.hidden = true; });
chairAccountOptions?.addEventListener("click", (event) => { if (event.target === chairAccountOptions) chairAccountOptions.hidden = true; });
document.querySelector("[data-account-change-photo]")?.addEventListener("click", () => { chairAccountOptions.hidden = true; openChairPhotoOptions(); });
document.querySelector("[data-account-delete]")?.addEventListener("click", async () => {
  chairAccountOptions.hidden = true;
  if (!window.confirm("Permanently delete this MTMM store account? This removes the store, chairperson profile, committee and trader records, invitations, saved photos and linked Firebase sign-in. This cannot be undone.")) return;
  const button = document.querySelector("[data-account-delete]");
  const note = document.querySelector(".dashboard-preview-note");
  if (button) button.disabled = true;
  if (note) note.textContent = "Deleting your MTMM account securely…";
  try {
    await mtmmApi("account/delete", { method: "POST", body: JSON.stringify({ confirm: true }) });
    await firebaseAuth.signOut();
    showView("home");
  } catch (error) {
    if (note) note.textContent = error.message || "The account could not be deleted. Please try again.";
    if (button) button.disabled = false;
  }
});
document.querySelector("[data-photo-options-close]")?.addEventListener("click", () => { chairPhotoOptions.hidden = true; });
chairPhotoOptions?.addEventListener("click", (event) => {
  if (event.target === chairPhotoOptions) chairPhotoOptions.hidden = true;
});
["chair-camera","chair-file"].forEach((id) => {
  const input = document.getElementById(id);
  input?.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      chairPhotoData = await prepareImage(file, 640);
      const photo = document.querySelector("[data-dashboard-chair-photo]");
      photo.src = chairPhotoData;
      photo.hidden = false;
      document.querySelector("[data-chair-initials]").hidden = true;
      chairPhotoOptions.hidden = true;
      await uploadProfilePhoto("chair", chairPhotoData);
      document.querySelector(".dashboard-preview-note").textContent = "Your chairperson photo has been saved securely.";
    } catch (error) {
      document.querySelector(".dashboard-preview-note").textContent = error.message || "Could not update the profile photo.";
    }
    input.value = "";
  });
});

const instructionForm = document.querySelector("[data-instruction-form]");
const instructionModal = document.querySelector("[data-instruction-modal]");
const instructionConfirm = document.querySelector("[data-instruction-confirm]");
if (instructionForm && instructionModal) {
  instructionForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = instructionForm.elements.instruction.value.trim();
    if (!value) return;
    instructionModal.dataset.pendingInstruction = value;
    instructionModal.hidden = false;
    instructionModal.querySelector('input[name="instructionAudience"][value="all"]').checked = true;
    instructionConfirm?.focus();
  });
  document.querySelectorAll("[data-instruction-cancel]").forEach((button) => button.addEventListener("click", () => {
    instructionModal.hidden = true;
    delete instructionModal.dataset.pendingInstruction;
  }));
  instructionModal.addEventListener("click", (event) => {
    if (event.target === instructionModal) {
      instructionModal.hidden = true;
      delete instructionModal.dataset.pendingInstruction;
    }
  });
  instructionConfirm?.addEventListener("click", () => {
    const value = instructionModal.dataset.pendingInstruction || "";
    if (!value) return;
    const audienceChoice = instructionModal.querySelector('input[name="instructionAudience"]:checked')?.value || "all";
    const audience = audienceChoice === "all" ? "Traders and committee members" : "Committee members only";
    recordActivity({kind:"instruction",direction:"outgoing",title:"Instruction sent",detail:value,audience});
    instructionForm.reset();
    instructionModal.hidden = true;
    delete instructionModal.dataset.pendingInstruction;
    const note = document.querySelector(".dashboard-preview-note");
    if (note) note.textContent = "Instruction saved to Activity for " + audience.toLowerCase() + ". It is not delivered to other devices until MTMM messaging is connected.";
  });
}

const loginForm = document.querySelector("[data-login-form]");
if (loginForm) {
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const note = document.querySelector("[data-login-note]");
    const button = loginForm.querySelector('button[type="submit"]');
    const original = button?.textContent || "Continue";
    if (button) { button.disabled = true; button.textContent = "Signing in…"; }
    if (note) note.textContent = "Signing in with Firebase…";
    try {
      await firebaseAuth.signInWithEmailAndPassword(
        String(loginForm.elements.identifier.value || "").trim(),
        String(loginForm.elements.password.value || "")
      );
      await mtmmApi("members/claim", { method: "POST", body: JSON.stringify({}) });
      const profile = await mtmmApi("login", { method: "POST", body: JSON.stringify({}) });
      if (profile.user.role !== selectedLoginRole) {
        await firebaseAuth.signOut();
        throw new Error("This account is registered as " + (loginRoleLabels[profile.user.role] || profile.user.role) + ". Please choose the correct Log in as option.");
      }
      if (profile.user.role === "chairperson") {
        applyChairpersonProfile(profile);
        await loadSavedPhotos();
        await loadStoreMembers();
      } else {
        applyMemberProfile(profile);
      }
      updateMarketIdentity(profile);
      showView("market");
      loginForm.reset();
      if (note) note.textContent = "Signed in successfully.";
    } catch (error) {
      if (note) note.textContent = error.code === "auth/user-not-found" || error.code === "auth/invalid-credential"
        ? "Firebase could not sign you in. If this is your existing MTMM email, use Google or choose Set up Firebase password below."
        : error.message || "We could not sign you in.";
    } finally {
      if (button) { button.disabled = false; button.textContent = original; }
    }
  });
}
document.querySelector("[data-member-signup]")?.addEventListener("click", async () => {
  const form = document.querySelector("[data-login-form]");
  const note = document.querySelector("[data-login-note]");
  const button = document.querySelector("[data-member-signup]");
  const email = String(form?.elements.identifier?.value || "").trim().toLowerCase();
  const password = String(form?.elements.password?.value || "");
  if (!email || !form?.elements.identifier?.checkValidity()) {
    if (note) note.textContent = "Enter the exact email address the chairperson used for your invitation.";
    form?.elements.identifier?.focus();
    return;
  }
  if (password.length < 8) {
    if (note) note.textContent = "Create a password with at least 8 characters.";
    form?.elements.password?.focus();
    return;
  }
  if (button) button.disabled = true;
  if (note) note.textContent = "Setting up your invited MTMM account…";
  try {
    let user;
    try {
      const credential = await firebaseAuth.createUserWithEmailAndPassword(email, password);
      user = credential.user;
    } catch (createError) {
      if (createError.code !== "auth/email-already-in-use") throw createError;
      // An existing Google-only Firebase identity can be given the password
      // chosen here, but only after the user proves ownership with Google.
      const googleResult = await firebaseAuth.signInWithPopup(googleProvider);
      user = googleResult.user;
      if (String(user.email || "").toLowerCase() !== email) {
        await firebaseAuth.signOut();
        throw new Error("The Google account you selected does not match the invitation email. Please try again with the invited email.");
      }
      const hasPassword = (user.providerData || []).some((provider) => provider.providerId === "password");
      if (hasPassword) {
        await firebaseAuth.signOut();
        const existingCredential = await firebaseAuth.signInWithEmailAndPassword(email, password);
        user = existingCredential.user;
      } else {
        const passwordCredential = firebase.auth.EmailAuthProvider.credential(email, password);
        await user.linkWithCredential(passwordCredential);
      }
    }
    // Save this state centrally so the setup button stays hidden on every device.
    await mtmmApi("members/password-ready", { method: "POST", body: JSON.stringify({}) });
    if (!user.emailVerified) await user.sendEmailVerification();
    await firebaseAuth.signOut();
    const signupButton = document.querySelector("[data-member-signup]");
    if (signupButton) signupButton.hidden = true;
    if (note) note.textContent = "Your password is set. Check the verification email sent to " + email + ", verify it, then sign in with your password to accept the invitation.";
  } catch (error) {
    if (note) {
      if (error.code === "auth/wrong-password" || error.code === "auth/invalid-credential") {
        note.textContent = "This email already has a password account. Enter its existing password to continue, or use Firebase password recovery if you have forgotten it.";
      } else if (error.code === "auth/account-exists-with-different-credential") {
        note.textContent = "This email already uses another sign-in method. Sign in with that method first, then contact the chairperson if you still cannot accept the invitation.";
      } else if (error.code === "auth/credential-already-in-use" || error.code === "auth/provider-already-linked") {
        note.textContent = "That password is already connected to an account. Sign in with the existing account to accept the invitation.";
      } else {
        note.textContent = error.message || "The invited account could not be set up. Please try again.";
      }
    }
  } finally {
    if (button) button.disabled = false;
  }
});
document.querySelector("[data-firebase-setup]")?.addEventListener("click", async () => {
  const form = document.querySelector("[data-login-form]");
  const note = document.querySelector("[data-login-note]");
  const button = document.querySelector("[data-firebase-setup]");
  const email = String(form?.elements.identifier?.value || "").trim().toLowerCase();
  const password = String(form?.elements.password?.value || "");
  if (!email || !form?.elements.identifier?.checkValidity()) {
    if (note) note.textContent = "Enter the Google email address for your existing MTMM account.";
    form?.elements.identifier?.focus();
    return;
  }
  if (password.length < 8) {
    if (note) note.textContent = "Enter a new password with at least 8 characters.";
    form?.elements.password?.focus();
    return;
  }
  if (button) { button.disabled = true; button.textContent = "Connecting password…"; }
  if (note) note.textContent = "Sign in with Google first. MTMM will add the password to that same account.";
  try {
    const result = await firebaseAuth.signInWithPopup(googleProvider);
    const user = result.user;
    if (String(user.email || "").toLowerCase() !== email) {
      await firebaseAuth.signOut();
      throw new Error("The Google account you selected does not match the email entered above. Please try again with the correct Google account.");
    }
    const hasPassword = (user.providerData || []).some((provider) => provider.providerId === "password");
    if (!hasPassword) {
      const credential = firebase.auth.EmailAuthProvider.credential(email, password);
      await user.linkWithCredential(credential);
    }
    const profile = await mtmmApi("login", { method: "POST", body: JSON.stringify({}) });
    applyChairpersonProfile(profile);
    await loadSavedPhotos();
    updateMarketIdentity(profile);
    showView("market");
    form.reset();
    if (note) note.textContent = hasPassword
      ? "This account already has a password. You can sign in with either Google or email and password."
      : "Password added successfully to your Google account. You can now use either sign-in method.";
    updatePasswordSetupVisibility(user);
  } catch (error) {
    if (note) {
      if (error.code === "auth/weak-password") note.textContent = "Choose a stronger password with at least 8 characters.";
      else if (error.code === "auth/provider-already-linked") note.textContent = "A password is already connected to this account. Use email and password to sign in.";
      else if (error.code === "auth/credential-already-in-use" || error.code === "auth/email-already-in-use") note.textContent = "That password sign-in is already attached to another Firebase account. Contact MTMM support so the accounts can be checked safely.";
      else note.textContent = error.message || "Password setup could not be completed.";
    }
  } finally {
    updatePasswordSetupVisibility(firebaseAuth.currentUser);
    if (button) { button.disabled = false; }
  }
});

function updatePasswordSetupVisibility(user) {
  const button = document.querySelector("[data-firebase-setup]");
  if (!button) return;
  const hasPassword = !!user && (user.providerData || []).some((provider) => provider.providerId === "password");
  button.hidden = hasPassword;
  button.textContent = "Create password for your existing account";
}

let presenceTimer = null;
let memberRefreshTimer = null;
firebaseAuth.onAuthStateChanged(async (user) => {
  updatePasswordSetupVisibility(user);
  if (presenceTimer) clearInterval(presenceTimer);
  if (memberRefreshTimer) clearInterval(memberRefreshTimer);
  presenceTimer = null;
  memberRefreshTimer = null;
  if (user) {
    const sendPresence = async () => {
      try { await mtmmApi("presence", { method: "POST", body: JSON.stringify({}) }); } catch {}
    };
    await sendPresence();
    presenceTimer = setInterval(sendPresence, 45000);
  }
});
document.querySelector("[data-google-login]")?.addEventListener("click", async () => {
  const note = document.querySelector("[data-login-note]");
  const button = document.querySelector("[data-google-login]");
  if (button) button.disabled = true;
  if (note) note.textContent = "Opening Google sign-in…";
  let googleResult = null;
  try {
    googleResult = await firebaseAuth.signInWithPopup(googleProvider);
    const profile = await mtmmApi("login", { method: "POST", body: JSON.stringify({}) });
    if (selectedLoginRole !== "chairperson" || profile.user.role !== selectedLoginRole) {
      await firebaseAuth.signOut();
      throw new Error("Google sign-in is currently available for chairperson accounts. Choose the correct Log in as option.");
    }
    applyChairpersonProfile(profile);
    await loadSavedPhotos();
    await loadStoreMembers();
    updateMarketIdentity(profile);
    showView("market");
    if (note) note.textContent = "Signed in successfully with Google.";
  } catch (error) {
    const accountNotFound = /no MTMM store profile is linked/i.test(error.message || "");
    if (accountNotFound) {
      // Firebase's Google popup can create a Firebase identity for a brand-new
      // Google sign-in. If MTMM has no matching profile, remove only that
      // newly-created Firebase identity so login does not leave an orphan.
      if (googleResult?.additionalUserInfo?.isNewUser && googleResult.user) {
        try { await googleResult.user.delete(); } catch (deleteError) {
          console.warn("Unlinked Firebase sign-in could not be removed:", deleteError);
        }
      }
      try { await firebaseAuth.signOut(); } catch {}
      if (note) note.textContent = "Account not found. Please create your MTMM store account first.";
    } else {
      if (note) note.textContent = error.message || "Google sign-in could not be completed.";
    }
  } finally {
    if (button) button.disabled = false;
  }
});
document.querySelector("[data-google-store]")?.addEventListener("click", async () => {
  const button = document.querySelector("[data-google-store]");
  const note = document.querySelector("[data-store-note]");
  if (button) button.disabled = true;
  if (note) note.textContent = "Opening Google sign-in…";
  try {
    const result = await firebaseAuth.signInWithPopup(googleProvider);
    const email = document.querySelector("#chair-email");
    const name = document.querySelector("#chair-name");
    if (email) email.value = result.user.email || "";
    if (name && !name.value.trim()) name.value = result.user.displayName || "";
    const password = document.querySelector("#chair-password");
    if (password) { password.required = false; password.disabled = true; password.placeholder = "Google account connected"; }
    if (note) note.textContent = "Google account connected. Complete the remaining chairperson details and create your store.";
  } catch (error) {
    if (note) note.textContent = error.message || "Google sign-in could not be completed.";
  } finally {
    if (button) button.disabled = false;
  }
});

document.querySelector("[data-logout]")?.addEventListener("click", async () => {
  const button = document.querySelector("[data-logout]");
  if (button) button.disabled = true;
  try {
    await mtmmApi("logout", { method: "POST" });
    await firebaseAuth.signOut();
    showView("home");
  } catch (error) {
    const note = document.querySelector(".dashboard-preview-note");
    if (note) note.textContent = error.message || "Could not log out. Please try again.";
  } finally {
    if (button) button.disabled = false;
  }
});

async function restoreChairpersonSession() {
  try {
    const profile = await mtmmApi("me");
    if (profile.authenticated) {
      if (profile.user?.role === "chairperson") {
        applyChairpersonProfile(profile);
        await loadSavedPhotos();
        await loadStoreMembers();
      } else {
        applyMemberProfile(profile);
      }
      updateMarketIdentity(profile);
      showView("market");
    }
  } catch (error) {
    console.warn("MTMM session could not be restored:", error.message);
  }
}
restoreChairpersonSession();

document.querySelector("[data-year]").textContent = new Date().getFullYear();



if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      console.error("MTMM offline support could not be registered:", error);
    });
  });
}

document.querySelector("[data-member-logout]")?.addEventListener("click", async () => { await firebaseAuth.signOut(); currentProfile = null; showView("home"); });
document.querySelector("[data-member-market]")?.addEventListener("click", () => showView("market"));
document.querySelector("[data-member-account-back]")?.addEventListener("click", () => showView("market"));
document.querySelector("[data-member-account-logout]")?.addEventListener("click", async () => { await firebaseAuth.signOut(); currentProfile = null; showView("home"); });

async function loadMemberAccountPhotos() {
  const loadPhoto = async (kind) => {
    const response = await fetch("/api/media/" + kind, { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) return;
    const imageUrl = URL.createObjectURL(await response.blob());
    if (kind === "store") {
      const cover = document.querySelector("[data-member-business-cover]");
      if (cover) cover.style.backgroundImage = 'linear-gradient(180deg,rgba(8,10,14,.18),rgba(8,10,14,.64)),url("' + imageUrl + '")';
    } else {
      const image = document.querySelector("[data-member-profile-image]");
      const initials = document.querySelector("[data-member-profile-initials]");
      if (image) { image.src = imageUrl; image.hidden = false; }
      if (initials) initials.hidden = true;
    }
  };
  await Promise.allSettled([loadPhoto("store"), loadPhoto("profile")]);
}

function bindMemberPhotoEditor(targetSelector, inputSelector, kind, maxDimension) {
  const target = document.querySelector(targetSelector);
  const input = document.querySelector(inputSelector);
  if (!target || !input) return;
  let lastTap = 0;
  const openPicker = () => input.click();
  target.addEventListener("dblclick", openPicker);
  target.addEventListener("touchend", (event) => {
    const now = Date.now();
    if (now - lastTap < 360) { event.preventDefault(); openPicker(); lastTap = 0; }
    else lastTap = now;
  }, { passive: false });
  target.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openPicker(); }
  });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    const status = document.querySelector("[data-member-photo-status]");
    try {
      if (status) status.textContent = "Preparing photo…";
      const dataUrl = await prepareImage(file, maxDimension);
      await uploadProfilePhoto(kind, dataUrl);
      if (kind === "store") {
        const cover = document.querySelector("[data-member-business-cover]");
        if (cover) cover.style.backgroundImage = 'linear-gradient(180deg,rgba(8,10,14,.18),rgba(8,10,14,.64)),url("' + dataUrl + '")';
      } else {
        const image = document.querySelector("[data-member-profile-image]");
        const initials = document.querySelector("[data-member-profile-initials]");
        if (image) { image.src = dataUrl; image.hidden = false; }
        if (initials) initials.hidden = true;
      }
      if (status) status.textContent = "Photo updated successfully.";
    } catch (error) {
      if (status) status.textContent = error.message || "Photo could not be updated. Please try again.";
    } finally {
      input.value = "";
    }
  });
}
bindMemberPhotoEditor("[data-member-business-cover]", "[data-member-business-file]", "store", 1600);
bindMemberPhotoEditor("[data-member-profile-avatar]", "[data-member-profile-file]", "profile", 640);
document.querySelector("[data-market-account]")?.addEventListener("click", openAccountFromMarket);
document.querySelector("[data-market-tab=\"account\"]")?.addEventListener("click", openAccountFromMarket);
document.querySelector("[data-market-tab=\"market\"]")?.addEventListener("click", () => showView("market"));
document.querySelector("[data-market-home]")?.addEventListener("click", (event) => { event.preventDefault(); showView("market"); });
document.querySelector("[data-market-location]")?.addEventListener("click", () => {
  const status = document.querySelector("[data-market-status]");
  if (status) status.textContent = "Market selection will follow the active MTMM mobile-market schedule. Bombo Market is shown as the current design preview.";
});
document.querySelectorAll("[data-market-tab]").forEach((button) => button.addEventListener("click", () => {
  document.querySelectorAll("[data-market-tab]").forEach((tab) => tab.classList.toggle("is-active", tab === button));
  const tab = button.dataset.marketTab;
  if (tab === "account" || tab === "market") return;
  const status = document.querySelector("[data-market-status]");
  if (status) status.textContent = tab === "stores" ? "Store discovery is being connected to verified MTMM store profiles." : tab === "sell" ? "Product publishing will be available to approved traders and store accounts." : "Your purchases and order tracking will appear here when checkout is connected.";
}));
document.querySelectorAll("[data-category]").forEach((button) => button.addEventListener("click", () => {
  const category = button.dataset.category;
  document.querySelectorAll("[data-category]").forEach((item) => item.classList.toggle("is-selected", item === button));
  document.querySelectorAll("[data-product-category]").forEach((card) => { card.hidden = category !== "all" && card.dataset.productCategory !== category; });
  const status = document.querySelector("[data-market-status]");
  if (status) status.textContent = "Previewing " + category + " listings. Live inventory will populate this section when trader product listings are enabled.";
}));
document.querySelector("[data-clear-category]")?.addEventListener("click", () => {
  document.querySelectorAll("[data-category]").forEach((item) => item.classList.remove("is-selected"));
  document.querySelectorAll("[data-product-category]").forEach((card) => { card.hidden = false; });
  const status = document.querySelector("[data-market-status]");
  if (status) status.textContent = "Showing the MTMM marketplace preview. Live products will appear as participating traders publish listings.";
});
document.querySelectorAll("[data-preview-buy]").forEach((button) => button.addEventListener("click", () => {
  const status = document.querySelector("[data-market-status]");
  if (status) status.textContent = "Purchasing is not active yet. These sample listings are for design preview only; live stock and checkout will be connected next.";
}));
document.querySelectorAll("[data-view-stall]").forEach((button) => button.addEventListener("click", () => {
  const status = document.querySelector("[data-market-status]");
  if (status) status.textContent = button.dataset.viewStall + " store page will show its verified products when store listings are connected.";
}));
document.querySelector("[data-market-search]")?.addEventListener("input", (event) => {
  const term = event.target.value.trim().toLowerCase();
  document.querySelectorAll(".market-seller-section").forEach((section) => {
    section.hidden = !!term && !section.textContent.toLowerCase().includes(term);
  });
});
