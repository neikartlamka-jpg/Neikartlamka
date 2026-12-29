/**
 * English: the source catalogue. Every other language is a partial copy of these keys and falls back to
 * this text, key by key, until a translator fills it in.
 *
 * Messages use a small ICU subset: `{name}` placeholders and `{count, plural, one {…} other {…}}`
 * (`#` is the number). Keep the copy voice of phase1plan.md §3.10: plain, warm, short, sentence case.
 *
 * Scope for now is the shared chrome (navigation, tab bar, cart, checkout, account menu, order statuses,
 * language and data-saver settings). Page bodies move over screen by screen.
 */
import { customerWeb } from "./en-customer-web";

/**
 * Shared chrome + the customer website (en-customer-web.ts) make `en`. The customer app's own copy
 * (`@toumun/i18n/app`), seller and admin copy (`@toumun/i18n/seller`, `@toumun/i18n/admin`) are separate
 * catalogues, so none of them ships to the website's browsers.
 */
const shared = {
  // Navigation and tab bar
  "nav.home": "Home",
  "nav.categories": "Categories",
  "nav.search": "Search",
  "nav.cart": "Cart",
  "nav.account": "Account",
  "nav.orders": "Orders",
  "nav.main": "Main",
  "nav.homeLink": "NEIKart home",
  "nav.cartItems": "{count, plural, one {# item} other {# items}}",
  "search.placeholder": "Search for products, shops and more",
  "search.clear": "Clear search",
  "skip.toContent": "Skip to content",

  // Footer
  "footer.shop": "Shop",
  "footer.help": "Help",
  "footer.company": "NEIKart",
  "footer.allCategories": "All categories",
  "footer.shopsNearYou": "Shops near you",
  "footer.madeInLamka": "Made in Lamka",
  "footer.newThisWeek": "New this week",
  "footer.secondHand": "Second hand",
  "footer.helpCentre": "Help centre",
  "footer.whereIsMyOrder": "Where is my order?",
  "footer.returnsRefunds": "Returns and refunds",
  "footer.delivery": "Delivery",
  "footer.cancelling": "Cancelling an order",
  "footer.reportProblem": "Report a problem",
  "footer.grievance": "Grievance officer",
  "footer.ranking": "How ranking works",
  "footer.darkPatterns": "Our dark-pattern pledge",
  "footer.terms": "Terms of use",
  "footer.privacy": "Privacy",
  "footer.credits": "Photo credits",
  "footer.about":
    "The shops of Lamka, on your phone. Every order is packed by a family business in Churachandpur and brought to your door by someone from town.",
  "footer.sell": "Run a shop in Lamka? Sell on NEIKart",
  "footer.place": "Churachandpur (Lamka), Manipur",
  "footer.contact": "Contact us",
  "footer.call": "Call",
  "footer.email": "Email",
  "footer.address": "Address",
  "footer.payments": "Pay by UPI, card, net banking or cash on delivery · Prices include GST",

  // Cart
  "cart.title": "Your cart",
  "cart.empty": "Your cart is empty",
  "cart.emptyBody": "Fresh rice, a new puan, a phone charger: shops near you deliver today.",
  "cart.startShopping": "Start shopping",
  "cart.soldBy": "Sold and delivered by",
  "cart.checkout": "Proceed to checkout",
  "cart.signInToCheckout": "Sign in to check out",
  "cart.changed": "Some items changed since you added them. Update your cart to continue.",
  "cart.update": "Update my cart",
  "cart.remove": "Remove",
  "cart.notDeliverable": "Doesn't deliver here",
  "cart.express": "Delivery within 1 hour",
  "cart.freeDelivery": "Free delivery from this shop",
  "cart.delivery": "Delivery from this shop",
  "cart.free": "Free",

  // Checkout
  "checkout.title": "Checkout",
  "checkout.secure": "Secure checkout",
  "checkout.backToCart": "Back to cart",
  "checkout.address": "Delivery address",
  "checkout.payment": "Payment method",
  "checkout.online": "UPI, card or net banking",
  "checkout.cod": "Cash on delivery",
  "checkout.payingOnline": "Paying online",
  "checkout.payAmount": "Pay {amount}",
  "checkout.payNow": "Pay now",
  "checkout.placeOrder": "Place order",
  "checkout.placeOrderAmount": "Place order · {amount}",

  // Account menu
  "account.title": "Account",
  "account.menu": "Account menu",
  "account.yours": "Your account",
  "account.signIn": "Sign in",
  "account.signOut": "Sign out",
  "account.newHere": "New to NEIKart? Signing in creates your account.",
  "account.orders": "Your orders",
  "account.orders.note": "Track, cancel or return items",
  "account.notifications": "Notifications",
  "account.notifications.note": "Order updates and replies",
  "account.returns": "Your returns",
  "account.returns.note": "Return requests and pickups",
  "account.refunds": "Your refunds",
  "account.refunds.note": "Status and amount of each refund",
  "account.payments": "Your payments",
  "account.payments.note": "Payment history for every order",
  "account.wishlist": "Your wishlist",
  "account.wishlist.note": "Items you saved for later",
  "account.alerts": "Stock and price alerts",
  "account.alerts.note": "Items you asked us to watch",
  "account.coupons": "Your coupons",
  "account.coupons.note": "Codes you can use right now",
  "account.reviews": "Your reviews",
  "account.reviews.note": "Edit or delete your ratings",
  "account.addresses": "Your addresses",
  "account.addresses.note": "Add or remove delivery addresses",
  "account.support": "Help tickets",
  "account.support.note": "Problems you've reported",
  "account.settings": "Account settings",
  "account.settings.note": "Name, email, alerts, delete account",

  // App account menu (the apps say "My …", as in the client's menu)
  "menu.activity": "Your activity",
  "menu.wishlist": "My wishlist",
  "menu.alertsCaption": "Back in stock and price drops",
  "menu.reviews": "My reviews",
  "menu.returns": "My returns",
  "menu.refunds": "My refunds",
  "menu.payments": "My payments",
  "menu.coupons": "My coupons",
  "menu.settingsHelp": "Settings and help",
  "menu.settingsCaption": "Name, email, updates, delete account",
  "menu.help": "Help & support",
  "menu.helpCaption": "Report a problem",
  "menu.tickets": "My tickets",
  "menu.ticketsCaption": "Your reports and our replies",
  "menu.addresses": "Delivery addresses",
  "cart.loading": "Loading your cart",
  "cart.emptyBodyApp":
    "Fresh produce, a new phone case, a quick snack — shops near you deliver today.",
  "cart.updateShort": "Update cart",

  // Seller app tabs
  "seller.today": "Today",
  "seller.products": "Products",

  // Order statuses, as customers see them
  "orderStatus.payment_pending": "Waiting for payment",
  "orderStatus.confirmed": "Order placed",
  "orderStatus.accepted": "Shop is preparing your order",
  "orderStatus.rejected": "Shop couldn't take this order",
  "orderStatus.packed": "Packed",
  "orderStatus.ready_for_pickup": "Packed, waiting for rider",
  "orderStatus.out_for_delivery": "On the way",
  "orderStatus.delivered": "Delivered",
  "orderStatus.delivery_failed": "Delivery attempt missed",
  "orderStatus.rto_initiated": "Returning to shop",
  "orderStatus.rto_delivered": "Returned to shop",
  "orderStatus.return_requested": "Return requested",
  "orderStatus.return_approved": "Return approved",
  "orderStatus.return_rejected": "Return not approved",
  "orderStatus.return_picked": "Return picked up",
  "orderStatus.return_received": "Return received by shop",
  "orderStatus.refunded": "Refunded",
  "orderStatus.cancelled": "Cancelled",

  // Language and data saver
  "prefs.title": "Language and data",
  "prefs.language": "Language",
  "prefs.languageHelp": "Menus, cart and checkout use this language. More of the app follows soon.",
  "prefs.dataSaver": "Data saver",
  "prefs.dataSaverHelp": "Smaller photos and no preloading. Good on a slow or costly connection.",
  "prefs.dataSaverAuto": "Your connection is slow, so smaller photos are on.",
  "prefs.saved": "Saved.",

  // Labels shared by the website and the app. The English source for the API, emails, seller and admin
  // stays in @toumun/contracts / @toumun/domain (CONDITION_LABEL, REVIEW_REPORT_REASON_LABEL,
  // TICKET_TOPIC_LABEL, RETURN_REASONS, SECOND_HAND_RETURN_RULE); keep the words the same.
  "condition.like_new": "Like new",
  "condition.good": "Good",
  "condition.fair": "Fair",
  "condition.for_parts": "For parts or repair",
  "reviewReport.abusive": "Abusive or hateful",
  "reviewReport.spam": "Spam or advertising",
  "reviewReport.off_topic": "Not about this product",
  "reviewReport.personal_info": "Shares someone's personal details",
  "reviewReport.fake": "Looks fake or paid for",
  "reviewReport.other": "Something else",
  "ticketTopic.order": "An order",
  "ticketTopic.payment": "A payment",
  "ticketTopic.refund": "A refund or return",
  "ticketTopic.delivery": "Delivery",
  "ticketTopic.product": "A product or shop",
  "ticketTopic.account": "My account",
  "ticketTopic.website": "The website or app isn't working",
  "ticketTopic.other": "Something else",
  "returnReason.damaged": "Arrived damaged",
  "returnReason.wrong_item": "Wrong item or size",
  "returnReason.not_as_described": "Not as described",
  "returnReason.quality": "Quality not as expected",
  "returnReason.missing_parts": "Parts or items missing",
  /** SECOND_HAND_RETURN_RULE; `days` is SECOND_HAND_RETURN_DAYS. */
  "returns.secondHandRule":
    "Returns only if it is not as described, within {days, plural, one {# day} other {# days}} of delivery, with photos.",
  /** SECOND_HAND_RETURN_SHORT, for a table cell. */
  "returns.secondHandShort": "{days, plural, one {# day} other {# days}}, only if not as described",

  // Shared
  "common.save": "Save",
  "common.cancel": "Cancel",
  "common.retry": "Try again",
  "common.loading": "Loading",
} as const;

export const en = { ...shared, ...customerWeb } as const;

export type MessageKey = keyof typeof en;
export type Catalogue = Partial<Record<MessageKey, string>>;
