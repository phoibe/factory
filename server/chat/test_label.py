"""The chat server's secret label (#737): only a 32 lowercase hex key gives an address."""
import unittest

from label import chat_label

KEY = "0123456789abcdef0123456789abcdef"


class ChatLabelTest(unittest.TestCase):
    def test_a_valid_key_gives_the_label(self):
        self.assertEqual(chat_label(KEY), "chat-" + KEY)

    def test_anything_else_gives_no_label(self):
        for key in ("", " ", KEY[:31], KEY + "0", KEY.upper(), "../x"):
            with self.subTest(key=key):
                self.assertIsNone(chat_label(key))


if __name__ == "__main__":
    unittest.main()
