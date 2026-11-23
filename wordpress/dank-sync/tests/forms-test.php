<?php
/**
 * Checks the app → site form submissions.
 *   php wordpress/dank-sync/tests/forms-test.php [path to gravityforms-export.json]
 *
 * 1. Contract with the real forms: every value the plugin sends exists in the
 *    exported Gravity Forms definition, every required visible field is
 *    filled and select/radio values are valid choices. (Skipped without the
 *    export, which is not in git.)
 * 2. Behaviour of submit() on Gravity Forms / WordPress stubs.
 */

define('ABSPATH', __DIR__);
define('MINUTE_IN_SECONDS', 60);
$exportFile = $argv[1] ?? __DIR__ . '/../../theme-src/gravityforms-export-2026-11-23.json';

class WP_User { public $ID = 146; public $user_login = 'testinv'; public $user_email = 'ana@example.com'; }
class WP_Error { public function __construct(public $code = '', public $message = '') {} public function get_error_message() { return $this->message; } }
function is_wp_error($v) { return $v instanceof WP_Error; }
function wp_strip_all_tags($s) { return trim(strip_tags($s)); }
$GLOBALS['current_user_id'] = 0; $GLOBALS['transients'] = []; $GLOBALS['filters'] = [];
function get_current_user_id() { return $GLOBALS['current_user_id']; }
function wp_set_current_user($id) { $GLOBALS['current_user_id'] = $id; $GLOBALS['user_log'][] = $id; }
function get_transient($k) { return $GLOBALS['transients'][$k] ?? false; }
function set_transient($k, $v, $t) { $GLOBALS['transients'][$k] = $v; }
function add_filter($tag, $cb, $prio = 10, $args = 1) { $GLOBALS['filters'][$tag][$prio][] = $cb; }
function remove_filter($tag, $cb, $prio = 10) {
    if (isset($GLOBALS['filters'][$tag][$prio])) {
        $GLOBALS['filters'][$tag][$prio] = array_values(array_filter($GLOBALS['filters'][$tag][$prio], fn ($c) => $c !== $cb));
    }
}
function has_filter($tag, $cb) {
    foreach ($GLOBALS['filters'][$tag] ?? [] as $prio => $cbs) if (in_array($cb, $cbs, true)) return $prio;
    return false;
}
function custom_validation2() {}
function apply_filters($tag, $value) { foreach ($GLOBALS['filters'][$tag] ?? [] as $cbs) foreach ($cbs as $cb) $value = $cb($value); return $value; }

// ---- Gravity Forms stub ------------------------------------------------------
class GF_Field { public function __construct(public $type = '', public $id = 0) {} }
class GFFormsModel { public static array $notes = []; public static function add_note($entry, $uid, $user, $note) { self::$notes[] = [$entry, $note]; } }
class GFAPI {
    public static array $submitted = []; public static $reply; public static array $forms = [];
    public static function get_form($id) { return self::$forms[$id] ?? false; }
    public static function submit_form($id, $values, $field_values, $target, $source) {
        self::$submitted[] = compact('id', 'values', 'target', 'source') + ['user' => get_current_user_id(), 'pwcheck' => has_filter('gform_field_validation_10_4', 'custom_validation2')];
        if (self::$reply instanceof Throwable) throw self::$reply;
        $r = self::$reply;
        if (empty($r['is_valid'])) apply_filters('gform_validation_message', '<div>' . ($r['general'] ?? '') . '</div>');
        return $r;
    }
}

require __DIR__ . '/../includes/forms.php';
use function DankSync\Forms\{map, submit};

$failures = 0;
function check(string $name, bool $ok, $detail = null): void
{
    global $failures;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . PHP_EOL;
    if (!$ok) { $failures++; if ($detail !== null) echo '     ' . json_encode($detail, JSON_UNESCAPED_UNICODE) . PHP_EOL; }
}

$user = new WP_User();
$cases = [
    'withdraw/card'  => ['withdraw', ['amount' => '400', 'method' => 'card', 'bankName' => 'BBVA', 'cardNumber' => '4111111111111111']],
    'withdraw/wire'  => ['withdraw', ['amount' => '4000', 'method' => 'wire', 'bankName' => 'Chase', 'routingNumber' => '021000021', 'swift' => 'CHASUS33', 'accountNumber' => '123456789', 'holderFirst' => 'Ana', 'holderLast' => 'Lopez', 'bankStreet' => '1 Main St', 'bankStreet2' => '', 'bankCity' => 'Miami', 'bankState' => 'FL', 'bankZip' => '33131', 'bankCountry' => 'United States', 'furtherCredit' => 'Yes', 'furtherCreditNote' => 'Account 99 at Fidelity']],
    'withdraw/wire-no-credit' => ['withdraw', ['amount' => '4000', 'method' => 'wire', 'bankName' => 'Chase', 'swift' => 'CHASUS33', 'accountNumber' => '1', 'holderFirst' => 'A', 'holderLast' => 'L', 'furtherCredit' => 'No', 'furtherCreditNote' => 'ignored']],
    'withdraw/check' => ['withdraw', ['amount' => '4000', 'method' => 'check', 'payeeFirst' => 'Ana', 'payeeLast' => 'Lopez', 'deliverTo' => 'Calle 1, Cabo']],
    'profile'        => ['profile', ['firstName' => 'Ana', 'lastName' => 'Lopez', 'appeal' => 'Mrs.', 'phone' => '+52 624 555 0100']],
    'security'       => ['security', ['email' => 'new@example.com']],
];

// ---- 1. Contract with the exported forms -----------------------------------------
if (is_file($exportFile)) {
    $export = json_decode(file_get_contents($exportFile), true);
    $forms = [];
    foreach ($export as $key => $form) {
        if ($key !== 'version') $forms[(int) $form['id']] = $form;
    }

    // Does a rule of the field's conditional logic hold for these values?
    $visible = function (array $field, array $values) {
        $logic = $field['conditionalLogic'] ?? null;
        if (!$logic) return true;
        $results = [];
        foreach ($logic['rules'] as $rule) {
            $actual = $values['input_' . str_replace('.', '_', (string) $rule['fieldId'])] ?? '';
            $results[] = match ($rule['operator']) {
                'is' => (string) $actual === (string) $rule['value'],
                '>'  => (float) $actual > (float) $rule['value'],
                '<'  => (float) $actual < (float) $rule['value'],
                default => false,
            };
        }
        $all = ($logic['logicType'] ?? 'all') === 'all' ? !in_array(false, $results, true) : in_array(true, $results, true);
        return ($logic['actionType'] ?? 'show') === 'show' ? $all : !$all;
    };

    foreach ($cases as $label => [$kind, $fields]) {
        $formId = DankSync\Forms\FORMS[$kind];
        $form = $forms[$formId] ?? null;
        check("$label: form $formId '" . ($form['title'] ?? '?') . "' is in the export", $form !== null);
        if (!$form) continue;

        $values = map($kind, $user, $fields);
        $known = [];
        $byId = [];
        foreach ($form['fields'] as $field) {
            $byId[(string) $field['id']] = $field;
            $known['input_' . $field['id']] = $field;
            foreach ($field['inputs'] ?? [] as $input) {
                $known['input_' . str_replace('.', '_', (string) $input['id'])] = $field;
            }
        }
        $unknown = array_values(array_diff(array_keys($values), array_keys($known)));
        check("$label: every value maps to a real field", $unknown === [], $unknown);

        // Required, visible fields must be filled (like the site's validation).
        $missing = [];
        foreach ($form['fields'] as $field) {
            if (empty($field['isRequired']) || !$visible($field, $values)) continue;
            $keys = [];
            if (!empty($field['inputs'])) {
                foreach ($field['inputs'] as $input) {
                    if (empty($input['isHidden'])) $keys[] = 'input_' . str_replace('.', '_', (string) $input['id']);
                }
                // Name fields: the site requires first and last only.
                if ($field['type'] === 'name') $keys = array_values(array_filter($keys, fn ($k) => preg_match('/_(3|6)$/', $k)));
                if ($field['type'] === 'checkbox') $keys = array_slice($keys, 0, 1);
            } else {
                $keys[] = 'input_' . $field['id'];
            }
            foreach ($keys as $k) if (trim((string) ($values[$k] ?? '')) === '') $missing[] = $k . ' (' . $field['label'] . ')';
        }
        check("$label: every required visible field is filled", $missing === [], $missing);

        // Hidden-by-logic fields must not be sent (the site would ignore them).
        $hidden = [];
        foreach ($values as $k => $v) {
            $field = $known[$k] ?? null;
            if ($field && $v !== '' && !$visible($field, $values)) $hidden[] = $k;
        }
        check("$label: nothing sent for fields the site would hide", $hidden === [], $hidden);

        // Select / radio values must be real choices.
        $badChoices = [];
        foreach ($values as $k => $v) {
            $field = $known[$k] ?? null;
            if ($field && in_array($field['type'], ['select', 'radio'], true) && $v !== '') {
                $allowed = array_column($field['choices'], 'value');
                if (!in_array($v, $allowed, true)) $badChoices[] = "$k=$v";
            }
        }
        check("$label: select/radio values are valid choices", $badChoices === [], $badChoices);
    }
} else {
    echo "skipped: contract with the real forms (export not found at $exportFile)\n";
}

// ---- 2. Behaviour of submit() ----------------------------------------------------
$form10 = ['id' => 10, 'fields' => [new GF_Field('number', 3), new GF_Field('page', 20), new GF_Field('select', 14), new GF_Field('page', 28), new GF_Field('number', 29)]];
GFAPI::$forms = [10 => $form10, 4 => ['id' => 4, 'fields' => [new GF_Field('name', 8)]], 3 => ['id' => 3, 'fields' => [new GF_Field('email', 4)]]];
$GLOBALS['filters']['gform_field_validation_10_4'][10][] = 'custom_validation2';
[$kind, $fields] = $cases['withdraw/wire'];

GFAPI::$reply = ['is_valid' => true, 'entry_id' => 77, 'confirmation_message' => '<p>Your withdrawal request was successfully received</p>'];
$ok = submit('withdraw', $user, $fields, 'req-1');
check('success: ok, entry id and the site\'s confirmation text', $ok['ok'] && $ok['entry_id'] === 77 && $ok['message'] === 'Your withdrawal request was successfully received', $ok);
$call = GFAPI::$submitted[0];
check('submitted to form 10 as the final page (3 pages)', $call['id'] === 10 && $call['target'] === 0 && $call['source'] === 3, $call);
check('submitted as the investor', $call['user'] === 146);
check('password check is skipped while submitting', $call['pwcheck'] === false);
check('password check is back afterwards', has_filter('gform_field_validation_10_4', 'custom_validation2') === 10);
check('current user is restored', get_current_user_id() === 0);
check('entry is marked as coming from the app', str_contains(GFFormsModel::$notes[0][1] ?? '', 'DANK Capital app') && GFFormsModel::$notes[0][0] === 77);

$again = submit('withdraw', $user, $fields, 'req-1');
check('retry of the same request does not create a second entry', $again === $ok && count(GFAPI::$submitted) === 1);

GFAPI::$reply = ['is_valid' => false, 'validation_messages' => [3 => 'The amount of withdrawal exceeds 10% of your current capital', 14 => 'This field is required.', 4 => 'Wrong password']];
$bad = submit('withdraw', $user, $fields, 'req-2');
check('validation errors reach the right app fields', !$bad['ok'] && $bad['errors']['amount'] === 'The amount of withdrawal exceeds 10% of your current capital' && $bad['errors']['method'] === 'This field is required.', $bad);
check('the confirmation-step field is not reported', !isset($bad['errors']['confirmation']) && !isset($bad['errors']['password']));
check('first message is the summary', $bad['message'] === 'The amount of withdrawal exceeds 10% of your current capital');
check('a failed request can be retried', submit('withdraw', $user, $fields, 'req-2')['ok'] === false && count(GFAPI::$submitted) === 3);

GFAPI::$reply = ['is_valid' => false, 'validation_messages' => [], 'general' => 'You can only submit this form once per day.'];
$limited = submit('withdraw', $user, $fields, 'req-3');
check('form-level message (1 request per day) is passed on', !$limited['ok'] && $limited['message'] === 'You can only submit this form once per day.', $limited);
check('filters and user are clean after every call', get_current_user_id() === 0 && empty($GLOBALS['filters']['gform_validation_message'][99] ?? []));

GFAPI::$reply = new RuntimeException('Gravity Forms exploded');
$boom = submit('withdraw', $user, $fields, 'req-4');
check('an exception becomes a failure, state restored', !$boom['ok'] && get_current_user_id() === 0 && has_filter('gform_field_validation_10_4', 'custom_validation2') === 10, $boom);

GFAPI::$reply = ['is_valid' => true, 'entry_id' => 5, 'confirmation_message' => 'Your profile information has been successfully updated.'];
$profile = submit('profile', $user, $cases['profile'][1], 'p-1');
check('profile goes to form 4', $profile['ok'] && GFAPI::$submitted[count(GFAPI::$submitted) - 1]['id'] === 4);
check('password check is only touched for form 10', GFAPI::$submitted[count(GFAPI::$submitted) - 1]['pwcheck'] === 10);

GFAPI::$forms = [];
check('missing form on the site is a clear failure', !submit('profile', $user, [], 'p-2')['ok']);

echo $failures ? "\n$failures failed\n" : "\nall passed\n";
exit($failures ? 1 : 0);
