/**
 * Register domain event subscribers here, one import per module.
 * Email automation (Provider Notices) subscribes to shift.scribe_changed and shift.opened.
 */
import "../email/subscribers";
import "../notifications/subscribers";
import "../time-off/subscribers";
import "../shifts/publishing";
import "../notifications/clinic";
import "../attendance/overtime";
