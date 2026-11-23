<?php
/**
 * Requests from the app, submitted through the site's own Gravity Forms as
 * the investor, so they behave exactly as if filled in on dank.capital:
 * the same validation (incl. the theme's 10% / $50,000 rules and the
 * "1 request per day" limit), the same entry in Forms → Entries, the same
 * emails to the team and to the investor.
 *
 *   withdraw  → form 10 "Withdraw"
 *   profile   → form 4  "User Front End: Profile Information"
 *   security  → form 3  "User Front End: Security Information"
 *
 * map_*() are pure (tested against the exported form definitions);
 * submit() talks to Gravity Forms.
 */

namespace DankSync\Forms;

use WP_User;

if (!defined('ABSPATH')) {
    exit;
}

const FORMS = ['withdraw' => 10, 'profile' => 4, 'security' => 3];

/** Entry note that marks where the request came from. */
const SOURCE_NOTE = 'Submitted from the DANK Capital app.';

/** What the site's "Type of deposit" select calls each method. */
const DEPOSIT_TYPES = [
    'card'  => 'Card deposit (Mexico only)',
    'wire'  => 'Wire Transfer',
    'check' => 'Check',
];

/** The site's form 10 asks for the account password; the app confirmed the request with an emailed code instead. */
const APP_CONFIRMATION = 'Confirmed in the DANK Capital app with an emailed code';

function str(array $f, string $key): string
{
    $value = $f[$key] ?? '';
    return is_scalar($value) ? trim((string) $value) : '';
}

/** @return array<string, string> Gravity Forms input_* values for form 10. */
function map_withdraw(WP_User $user, array $f): array
{
    $amount = str($f, 'amount');
    $method = str($f, 'method');
    $values = [
        // Hidden/prefilled fields the site fills from the logged-in user.
        'input_10' => (string) $user->user_login,
        'input_31' => (string) $user->user_email,
        'input_8'  => gmdate('M d, Y'),
        'input_3'  => $amount,
        'input_4'  => APP_CONFIRMATION,
        'input_14' => DEPOSIT_TYPES[$method] ?? '',
        'input_29' => $amount,
        'input_30_1' => 'Yes this is right',
    ];

    if ($method === 'card') {
        $values += [
            'input_15' => str($f, 'bankName'),
            'input_16' => str($f, 'cardNumber'),
        ];
    } elseif ($method === 'check') {
        $values += [
            'input_18_3' => str($f, 'payeeFirst'),
            'input_18_6' => str($f, 'payeeLast'),
            'input_19'   => str($f, 'deliverTo'),
        ];
    } elseif ($method === 'wire') {
        $credit = str($f, 'furtherCredit') === 'Yes' ? 'Yes' : 'No';
        $values += [
            'input_21'   => str($f, 'routingNumber'),
            'input_33'   => str($f, 'swift'),
            'input_22'   => str($f, 'accountNumber'),
            'input_23_3' => str($f, 'holderFirst'),
            'input_23_6' => str($f, 'holderLast'),
            'input_27'   => str($f, 'bankName'),
            'input_24_1' => str($f, 'bankStreet'),
            'input_24_2' => str($f, 'bankStreet2'),
            'input_24_3' => str($f, 'bankCity'),
            'input_24_4' => str($f, 'bankState'),
            'input_24_5' => str($f, 'bankZip'),
            'input_24_6' => str($f, 'bankCountry'),
            'input_25'   => $credit,
            'input_26'   => $credit === 'Yes' ? str($f, 'furtherCreditNote') : '',
        ];
    }
    return $values;
}

/** @return array<string, string> input_* values for form 4. */
function map_profile(WP_User $user, array $f): array
{
    return [
        'input_8_3' => str($f, 'firstName'),
        'input_8_6' => str($f, 'lastName'),
        'input_9'   => str($f, 'appeal'),
        'input_15'  => str($f, 'phone'),
    ];
}

/** @return array<string, string> input_* values for form 3 (the password is not changed from the app). */
function map_security(WP_User $user, array $f): array
{
    return [
        'input_3' => (string) $user->user_login,
        'input_4' => str($f, 'email'),
        'input_5' => '',
    ];
}

function map(string $kind, WP_User $user, array $fields): array
{
    return match ($kind) {
        'withdraw' => map_withdraw($user, $fields),
        'profile'  => map_profile($user, $fields),
        'security' => map_security($user, $fields),
        default    => throw new \InvalidArgumentException("Unknown form: $kind"),
    };
}

/**
 * Which app field each Gravity Forms field id belongs to, so the app can show
 * the site's validation message under the right input.
 */
const FIELD_NAMES = [
    'withdraw' => [
        3 => 'amount', 4 => 'confirmation', 14 => 'method', 15 => 'bankName', 16 => 'cardNumber',
        18 => 'payee', 19 => 'deliverTo', 21 => 'routingNumber', 33 => 'swift', 22 => 'accountNumber',
        23 => 'holder', 27 => 'bankName', 24 => 'bankAddress', 25 => 'furtherCredit',
        26 => 'furtherCreditNote', 29 => 'amount', 30 => 'confirmed',
    ],
    'profile'  => [8 => 'name', 9 => 'appeal', 15 => 'phone'],
    'security' => [3 => 'username', 4 => 'email', 5 => 'password'],
];

/**
 * Submit one request as the investor.
 *
 * @return array{ok: bool, message: string, errors: array<string, string>, entry_id: int|null}
 */
function submit(string $kind, WP_User $user, array $fields, string $request_id): array
{
    if (!class_exists('GFAPI')) {
        return failure('The site\'s form plugin (Gravity Forms) is not active.');
    }
    $form_id = FORMS[$kind] ?? 0;
    $form    = $form_id ? \GFAPI::get_form($form_id) : false;
    if (!$form) {
        return failure("Form $form_id was not found on the site.");
    }

    // A retry of the same request (flaky network) must not create a second entry.
    $key  = 'dank_sync_form_' . md5($kind . '|' . $user->ID . '|' . $request_id);
    $done = $request_id !== '' ? get_transient($key) : false;
    if (is_array($done)) {
        return $done;
    }

    $previous = get_current_user_id();
    wp_set_current_user($user->ID);

    // Form 10 checks the password against the logged-in user's hash; the app
    // has no site password. The request was confirmed by an emailed code.
    $restore_password_check = false;
    if ($kind === 'withdraw' && function_exists('custom_validation2')
        && has_filter('gform_field_validation_10_4', 'custom_validation2') !== false) {
        remove_filter('gform_field_validation_10_4', 'custom_validation2', 10);
        $restore_password_check = true;
    }

    // Form-level messages (e.g. "1 request per day") are not tied to a field.
    $general = '';
    $capture = function ($message) use (&$general) {
        $general = trim(wp_strip_all_tags((string) $message));
        return $message;
    };
    add_filter('gform_validation_message', $capture, 99);

    try {
        $pages  = 1;
        foreach ($form['fields'] as $field) {
            if (($field->type ?? '') === 'page') {
                $pages++;
            }
        }
        $result = \GFAPI::submit_form($form_id, map($kind, $user, $fields), [], 0, $pages);
    } catch (\Throwable $error) {
        $result = new \WP_Error('submit_failed', $error->getMessage());
    } finally {
        remove_filter('gform_validation_message', $capture, 99);
        if ($restore_password_check) {
            add_filter('gform_field_validation_10_4', 'custom_validation2', 10, 4);
        }
        wp_set_current_user($previous);
    }

    if (is_wp_error($result)) {
        return failure($result->get_error_message());
    }

    if (empty($result['is_valid'])) {
        $names  = FIELD_NAMES[$kind] ?? [];
        $errors = [];
        foreach ((array) ($result['validation_messages'] ?? []) as $id => $message) {
            $name = $names[(int) $id] ?? 'form';
            $errors[$name] ??= trim(wp_strip_all_tags((string) $message));
        }
        // Ignore the confirmation-step field: the app has no such step.
        unset($errors['confirmation']);
        $message = $general !== '' ? $general : ($errors ? reset($errors) : 'The request was not accepted. Please check the details.');
        return ['ok' => false, 'message' => $message, 'errors' => $errors, 'entry_id' => null];
    }

    $entry_id = (int) ($result['entry_id'] ?? 0);
    if ($entry_id && class_exists('GFFormsModel')) {
        \GFFormsModel::add_note($entry_id, 0, 'DANK Capital app', SOURCE_NOTE . ' Login: ' . $user->user_login);
    }
    $message = trim(wp_strip_all_tags((string) ($result['confirmation_message'] ?? '')));
    $success = ['ok' => true, 'message' => $message, 'errors' => [], 'entry_id' => $entry_id ?: null];
    if ($request_id !== '') {
        set_transient($key, $success, 15 * MINUTE_IN_SECONDS);
    }
    return $success;
}

function failure(string $message): array
{
    return ['ok' => false, 'message' => $message, 'errors' => [], 'entry_id' => null];
}
