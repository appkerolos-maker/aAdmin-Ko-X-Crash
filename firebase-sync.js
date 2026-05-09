/**
 * نظام المزامنة مع Firebase
 * هذا الملف مسؤول عن نقل البيانات من التخزين المحلي إلى السحاب لكي يراها الأدمن
 */

let db;

function initFirebase() {
    if (typeof firebase === 'undefined') return;
    
    try {
        if (!firebase.apps.length) {
            firebase.initializeApp(firebaseConfig);
        }
        db = firebase.database();
        
        // مزامنة فورية عند الاتصال لضمان رؤية البيانات من الأجهزة الأخرى
        syncFromFirebase();
        
        console.log("Firebase Global Sync Active");
    } catch (error) {
        console.error("Firebase Init Error:", error);
    }
}

// تعديل دالة المزامنة من السحاب لتحديث حالة النشاط والأرباح
function syncFromFirebase() {
    if (!db) return;

    // مزامنة المستخدمين والرصيد والنشاط
    db.ref('users').on('value', (snapshot) => {
        const remoteUsers = snapshot.val();
        if (!remoteUsers) return;

        const localUsers = JSON.parse(localStorage.getItem('melcrash_users') || "[]");
        const localBalances = JSON.parse(localStorage.getItem('melcrash_user_balances') || "{}");
        const localActivity = JSON.parse(localStorage.getItem('melcrash_user_activity') || "{}");

        Object.keys(remoteUsers).forEach(username => {
            const remoteUser = remoteUsers[username];
            let localUser = localUsers.find(u => u.username === username);
            
            if (!localUser) {
                localUser = {
                    userId: remoteUser.userId || `U${Date.now()}`,
                    username: username,
                    password: remoteUser.password || "123456"
                };
                localUsers.push(localUser);
            }
            
            // تحديث الإعدادات في الكائن المحلي
            localUser.limitX2 = remoteUser.limitX2 || false;
            localUser.limit150 = remoteUser.limit150 || false;
            localUser.limit115 = remoteUser.limit115 || false;
            localUser.scriptMode = remoteUser.scriptMode || false;
            localUser.isBanned = remoteUser.isBanned || false;

            localBalances[username] = remoteUser.balance || 0;
            if (remoteUser.lastAt) {
                localActivity[username] = { lastAt: remoteUser.lastAt };
            }
        });

        localStorage.setItem('melcrash_users', JSON.stringify(localUsers));
        localStorage.setItem('melcrash_user_balances', JSON.stringify(localBalances));
        localStorage.setItem('melcrash_user_activity', JSON.stringify(localActivity));
        
        if (typeof updateTopBalance === 'function') updateTopBalance();
        if (typeof render === 'function') render();
        if (typeof renderUsersSection === 'function') renderUsersSection();
    });

    // استماع لطلبات الإيداع الجديدة (للأدمن فقط)
    db.ref('deposits').limitToLast(1).on('child_added', (snapshot) => {
        const req = snapshot.val();
        if (!req) return;
        
        // إذا كان الطلب جديداً (خلال آخر 10 ثوانٍ) وهو قيد المراجعة
        const isRecent = (Date.now() - new Date(req.createdAt).getTime()) < 10000;
        if (isRecent && req.status === 'pending' && window.location.href.includes('index.html')) {
            sendLocalNotification("طلب إيداع جديد 💰", `المستخدم: ${req.username} - المبلغ: ${req.amount} ج.م`);
            if (typeof playAlert === 'function') playAlert();
        }
    });

    // استماع لطلبات السحب الجديدة (للأدمن فقط)
    db.ref('withdrawals').limitToLast(1).on('child_added', (snapshot) => {
        const req = snapshot.val();
        if (!req) return;
        
        const isRecent = (Date.now() - new Date(req.createdAt).getTime()) < 10000;
        if (isRecent && req.status === 'pending' && window.location.href.includes('index.html')) {
            sendLocalNotification("طلب سحب جديد 💸", `المستخدم: ${req.username} - المبلغ: ${req.amount} ج.م`);
            if (typeof playAlert === 'function') playAlert();
        }
    });

    // استماع لتحديثات العمليات (للاعب فقط)
    db.ref('transactions').limitToLast(1).on('child_added', (snapshot) => {
        const tx = snapshot.val();
        if (!tx) return;

        const isRecent = (Date.now() - new Date(tx.createdAt).getTime()) < 10000;
        const currentLocalUser = localStorage.getItem('melcrash_session');
        
        if (isRecent && tx.username === currentLocalUser && !window.location.href.includes('admin.html')) {
            if (tx.status === 'approved') {
                sendLocalNotification("تم قبول العملية", `تم قبول طلب ${tx.type === 'deposit' ? 'الإيداع' : 'السحب'} بنجاح: ${tx.amount} ج.م`);
            } else if (tx.status === 'rejected') {
                sendLocalNotification("تم رفض العملية", `للأسف تم رفض طلب ${tx.type === 'deposit' ? 'الإيداع' : 'السحب'}: ${tx.amount} ج.م`);
            }
        }
    });

    // مزامنة سجل الأرباح (Game History) للأدمن
    db.ref('game_history').on('value', (snapshot) => {
        const remoteHistory = snapshot.val();
        if (remoteHistory) {
            localStorage.setItem('melcrash_game_history', JSON.stringify(remoteHistory));
            if (typeof renderUsersSection === 'function') renderUsersSection();
        }
    });

    // مزامنة طلبات الإيداع للجميع (لاعب وأدمن)
    db.ref('deposits').on('value', (snapshot) => {
        const remoteDeposits = snapshot.val();
        if (remoteDeposits) {
            // جلب الصور بشكل متوازي لضمان ظهورها
            db.ref('deposit_images').once('value', (imgSnapshot) => {
                const images = imgSnapshot.val() || {};
                const list = Object.values(remoteDeposits).map(req => {
                    let finalImageData = "";
                    const imgObj = images[req.id];
                    if (imgObj) {
                        if (imgObj.isSplit && imgObj.parts) {
                            // تحويل الأجزاء من Object (إذا جاءت هكذا من Firebase) إلى Array ثم دمجها
                            const partsArray = Object.values(imgObj.parts);
                            finalImageData = partsArray.join('');
                        } else {
                            finalImageData = imgObj.imageData || "";
                        }
                    }
                    return { ...req, imageData: finalImageData };
                }).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
                
                localStorage.setItem('melcrash_deposit_requests', JSON.stringify(list));
                if (typeof render === 'function') render();
            });
        }
    });

    // مزامنة طلبات السحب للجميع
    db.ref('withdrawals').on('value', (snapshot) => {
        const remoteWithdrawals = snapshot.val();
        if (remoteWithdrawals) {
            const list = Object.values(remoteWithdrawals).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
            localStorage.setItem('melcrash_withdrawal_requests', JSON.stringify(list));
            if (typeof render === 'function') render();
        }
    });

    // مزامنة سجل العمليات (Transactions)
    db.ref('transactions').on('value', (snapshot) => {
        const remoteTxs = snapshot.val();
        if (remoteTxs) {
            const list = Object.values(remoteTxs).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
            localStorage.setItem('melcrash_transactions', JSON.stringify(list));
            if (typeof render === 'function') render();
        }
    });
}

// مزامنة طلب إيداع للسحاب
async function syncDepositRequest(request) {
    if (!db) {
        console.error("Firebase DB not initialized for deposit sync");
        return;
    }
    try {
        console.log("Attempting to sync deposit:", request.id);
        
        // إنشاء نسخة من الطلب بدون الصورة لتقليل الحجم لضمان المزامنة
        const { imageData, ...requestWithoutImage } = request;
        
        // إرسال البيانات الأساسية أولاً
        await db.ref('deposits/' + request.id).set(requestWithoutImage);
        
        // محاولة إرسال الصورة بشكل منفصل إذا كانت موجودة
        if (imageData) {
            await db.ref('deposit_images/' + request.id).set({ imageData });
        }
        
        console.log("Deposit synced successfully to cloud");
    } catch (e) { 
        console.error("Deposit sync error:", e);
    }
}

async function syncWithdrawalRequest(request) {
    if (!db) {
        console.error("Firebase DB not initialized for withdrawal sync");
        return;
    }
    try {
        console.log("Attempting to sync withdrawal:", request.id);
        await db.ref('withdrawals/' + request.id).set(request);
        console.log("Withdrawal synced successfully to cloud");
    } catch (e) { 
        console.error("Withdrawal sync error:", e);
        alert("خطأ في مزامنة السحب: " + e.message);
    }
}

async function syncTransaction(transaction) {
    if (!db) return;
    try {
        await db.ref('transactions/' + transaction.id).set(transaction);
        console.log("Transaction synced successfully:", transaction.id);
    } catch (e) { console.error("Transaction sync error:", e); }
}

// وظيفة إرسال إشعار للنظام (Web Notifications)
function sendLocalNotification(title, body) {
    if (!("Notification" in window)) return;
    
    if (Notification.permission === "granted") {
        new Notification(title, { body, icon: './icon.ico' });
    } else if (Notification.permission !== "denied") {
        Notification.requestPermission().then(permission => {
            if (permission === "granted") {
                new Notification(title, { body, icon: './icon.ico' });
            }
        });
    }
}

// طلب الإذن عند التحميل
if ("Notification" in window && Notification.permission !== "granted" && Notification.permission !== "denied") {
    Notification.requestPermission();
}

// مزامنة مستخدم جديد
async function syncUserAccount(userData) {
    if (!db) return;
    try {
        await db.ref('users/' + userData.username).update({
            userId: userData.userId,
            username: userData.username,
            password: userData.password,
            balance: userData.balance || 0,
            lastAt: new Date().toISOString()
        });
    } catch (e) { console.error(e); }
}

// مزامنة رصيد المستخدم للسحاب عند كل تغيير (مكسب أو خسارة) مع إرسال سجل الجولة
async function syncUserBalance(username, newBalance, profitData = null) {
    if (!db) return;
    try {
        const updates = { 
            balance: newBalance,
            lastAt: new Date().toISOString()
        };
        await db.ref('users/' + username).update(updates);
        
        // إذا كان هناك بيانات جولة (مكسب/خسارة)، أرسلها للسحاب
        if (profitData) {
            const historyId = `H${Date.now()}`;
            await db.ref('game_history/' + username + '/' + historyId).set({
                profit: profitData.profit,
                multiplier: profitData.multiplier || 0,
                createdAt: new Date().toISOString()
            });
        }
        
        console.log("Balance and history synced for:", username);
    } catch (e) { console.error("Balance/History sync error:", e); }
}

// مزامنة التوقع لبرنامج Predictor
async function syncPrediction(value) {
    if (!db) return;
    try {
        await db.ref('current_prediction').set({
            value: value,
            at: new Date().toISOString()
        });
    } catch (e) { console.error("Prediction sync error:", e); }
}
